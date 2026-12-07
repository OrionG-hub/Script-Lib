import { HttpError, reply, required, httpsBase, config, segments, allowed, apiRoot, upstream, readJson, safeEqual, rawLink } from './common.js';
import { repositoryInfo, giteaHeaders } from './raw.js';

const HELP = '发送一个 HTTP 或 HTTPS 链接生成短链。普通网址已有自定义短链时会列出全部。\nGitea 文件或 Raw 代理链接使用文件名作为短码，私库自动携带 Raw Token。\n指定名称：/short 新名称 链接';
const RAW_NAMED_TAG = 'gitea-raw-named';
const URL_NAMED_TAG = 'telegram-url-named';
const TELEGRAM_MESSAGE_LIMIT = 4096;
async function send(env, chatId, messageId, text) {
    const token = required(env, 'TELEGRAM_BOT_TOKEN');
    const response = await upstream(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true },
            reply_parameters: { message_id: messageId, allow_sending_without_reply: true } })
    });
    if (!response.ok || !(await readJson(response, 'Telegram')).ok) throw new HttpError('Telegram reply failed.', 502);
}
function convertedLink(env, repo, file, ref, defaultBranch, requiresAuth) {
    const target = new URL(rawLink(env, repo, file, ref, defaultBranch));
    if (requiresAuth) target.searchParams.set('token', required(env, 'TOKEN'));
    return { longUrl: target.href, private: requiresAuth, rawFile: true };
}
export async function convert(input, env) {
    if (typeof input !== 'string' || /\s/.test(input.trim())) throw new HttpError('请单独发送一个完整链接。');
    let url;
    const value = input.trim();
    if (!/^https?:\/\//i.test(value)) throw new HttpError('请发送有效的 HTTP 或 HTTPS 链接。');
    try { url = new URL(value); } catch { throw new HttpError('请发送有效的 HTTP 或 HTTPS 链接。'); }
    if (url.username || url.password) throw new HttpError('链接不能包含用户名或密码。');
    const rawBase = new URL(httpsBase(required(env, 'RAW_BASE_URL')));
    const base = new URL(httpsBase(required(env, 'GITEA_URL')));
    if (url.origin !== rawBase.origin && url.origin !== base.origin) {
        if (url.hostname === rawBase.hostname || url.hostname === base.hostname) throw new HttpError('请使用配置的 Gitea 或 Raw 代理地址。');
        return { longUrl: url.href, private: false, rawFile: false };
    }
    const cfg = config(env);
    if (url.origin === rawBase.origin) {
        // Preserve ref and use the configured token for private repositories.
        const [repo, ...files] = segments(url.pathname);
        if (!files.length) throw new HttpError('请发送包含仓库和文件路径的 Raw 代理链接。');
        allowed(cfg, repo);
        const info = await repositoryInfo(cfg, repo, env);
        const ref = url.searchParams.get('ref') ?? info.defaultBranch;
        if (!ref || ref.length > 1024 || /[\x00-\x1f\x7f]/.test(ref)) throw new HttpError('无效的 ref。');
        return convertedLink(env, repo, files.join('/'), ref, info.defaultBranch, info.requiresAuth);
    }
    const prefix = base.pathname.replace(/\/$/, '');
    if (!url.pathname.startsWith(`${prefix}/`)) throw new HttpError('请使用配置的 Gitea 地址。');
    const [owner, repo, mode, kind, ...tail] = segments(url.pathname.slice(prefix.length));
    if (owner !== cfg.owner) throw new HttpError('仅支持配置的仓库所有者。');
    allowed(cfg, repo);
    if (!['src', 'raw'].includes(mode) || !['branch', 'tag', 'commit'].includes(kind) || tail.length < 2) throw new HttpError('请发送文件页面或 Raw 文件链接。');
    const info = await repositoryInfo(cfg, repo, env);
    let ref, file;
    if (kind === 'commit') {
        if (!/^[a-f0-9]{7,64}$/i.test(tail[0])) throw new HttpError('无效的提交 ID。');
        ref = tail[0]; file = tail.slice(1).join('/');
    } else {
        // Gitea resolves slash-containing refs by longest matching ref name.
        // Bound probes so malicious/deep paths cannot exhaust subrequest limits.
        if (tail.length > 21) throw new HttpError('路径过深，请使用提交链接。');
        for (let i = tail.length - 1; i > 0; i--) {
            const candidate = tail.slice(0, i).join('/');
            const endpoint = kind === 'branch' ? 'branches' : 'tags';
            const response = await upstream(`${apiRoot(cfg, repo)}/${endpoint}/${encodeURIComponent(candidate)}`, { headers: giteaHeaders(env, info.requiresAuth) });
            await response.body?.cancel();
            if (response.ok) { ref = candidate; file = tail.slice(i).join('/'); break; }
            if (response.status !== 404) throw new HttpError('Gitea 分支或标签查询失败。', 502);
        }
        if (!ref) throw new HttpError('找不到对应分支或标签。', 404);
    }
    if (kind === 'tag') ref = `refs/tags/${ref}`;
    return convertedLink(env, repo, file, ref, kind === 'branch' ? info.defaultBranch : null, info.requiresAuth);
}
export function shortName(longUrl, requested) {
    let name = requested;
    if (name === undefined) {
        const filename = decodeURIComponent(new URL(longUrl).pathname.split('/').at(-1));
        const dot = filename.lastIndexOf('.');
        name = (dot > 0 ? filename.slice(0, dot) : filename).replace(/\s+/gu, '-');
    }
    if (typeof name !== 'string' || !/^[\p{L}\p{N}_.-]{1,128}$/u.test(name) || ['.', '..'].includes(name)) {
        throw new HttpError('短链名称需为 1–128 个中英文、数字、点、下划线或连字符。请发送：/short 新名称 链接');
    }
    return name;
}
function shortUrl(data) {
    let result;
    try { result = new URL(data.shortUrl); } catch { throw new HttpError('Shlink 未返回有效短链。', 502); }
    if (result.protocol !== 'https:' || result.username || result.password) throw new HttpError('Shlink 未返回有效 HTTPS 短链。', 502);
    return result.href;
}
async function existingNamed(longUrl, base, headers, tag, firstOnly) {
    const matches = new Set();
    for (let page = 1; ; page++) {
        const query = new URLSearchParams({ searchTerm: longUrl, 'tags[]': tag, itemsPerPage: '100', orderBy: 'dateCreated-DESC', page: String(page) });
        const response = await upstream(`${base}/rest/v3/short-urls?${query}`, { headers });
        if (!response.ok) throw new HttpError('Shlink 已有短链查询失败。', 502);
        const data = (await readJson(response, 'Shlink')).shortUrls;
        if (!Array.isArray(data?.data) || !Number.isInteger(data.pagination?.pagesCount) || data.pagination.pagesCount < 0) throw new HttpError('Shlink 短链查询响应无效。', 502);
        for (const item of data.data) {
            if (item.longUrl !== longUrl) continue;
            const link = shortUrl(item);
            if (firstOnly) return link;
            matches.add(link);
        }
        if (page >= data.pagination.pagesCount) return [...matches].join('\n');
        if (firstOnly && page === 3) throw new HttpError('匹配记录过多，请发送：/short 新名称 链接');
    }
}
export async function shorten(longUrl, env, requested, rawFile = true) {
    const base = httpsBase(required(env, 'SHLINK_API_URL'));
    const headers = { 'Content-Type': 'application/json', 'X-Api-Key': required(env, 'SHLINK_API_KEY') };
    const namedTag = rawFile ? RAW_NAMED_TAG : URL_NAMED_TAG;
    if (requested === undefined) {
        const existing = await existingNamed(longUrl, base, headers, namedTag, rawFile);
        if (existing) return existing;
    }
    const customSlug = rawFile || requested !== undefined ? shortName(longUrl, requested) : undefined;
    const payload = { longUrl, customSlug, findIfExists: true, crawlable: false, forwardQuery: rawFile };
    if (rawFile) {
        payload.tags = ['gitea-raw', namedTag];
    } else {
        // Supply a title so Shlink does not fetch the submitted URL to resolve it.
        payload.title = new URL(longUrl).hostname;
        payload.tags = [customSlug === undefined ? 'telegram-url-auto' : namedTag];
    }
    const response = await upstream(`${base}/rest/v3/short-urls`, {
        method: 'POST', headers,
        body: JSON.stringify(payload)
    });
    if ([400, 409].includes(response.status)) {
        const problem = await readJson(response, 'Shlink');
        if (problem.type === 'https://shlink.io/api/error/non-unique-slug') throw new HttpError(`短链名称「${customSlug}」已被占用，未修改原链接。请发送：/short 新名称 链接`, 409);
    }
    if (!response.ok) throw new HttpError('Shlink 短链生成失败。', 502);
    const data = await readJson(response, 'Shlink');
    return shortUrl(data);
}
export async function webhook(request, env) {
    if (request.method !== 'POST') return reply('Method Not Allowed', 405);
    if (!await safeEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), required(env, 'TELEGRAM_WEBHOOK_SECRET'))) return reply('Unauthorized.', 401);
    let update;
    try { update = await request.json(); } catch { throw new HttpError('Invalid Telegram update.'); }
    const message = update?.message;
    const ids = required(env, 'ALLOWED_TELEGRAM_USER_IDS').split(',').map(id => id.trim());
    if (!ids.every(id => /^\d+$/.test(id))) throw new HttpError('Invalid Telegram user allowlist.', 500);
    if (!message || message.chat?.type !== 'private' || !ids.includes(String(message.from?.id))) return reply('OK');
    let text;
    if (typeof message.text !== 'string' || /^\/(start|help)(?:@\w+)?(?:\s|$)/.test(message.text)) {
        text = HELP;
    } else {
        try {
            const command = message.text.trim().match(/^\/short(?:@\w+)?\s+(\S+)\s+(\S+)$/u);
            if (/^\/short(?:@\w+)?(?:\s|$)/u.test(message.text.trim()) && !command) throw new HttpError('用法：/short 新名称 链接');
            const link = await convert(command ? command[2] : message.text, env);
            text = await shorten(link.longUrl, env, command?.[1], link.rawFile);
        } catch (error) {
            if (!(error instanceof HttpError)) throw error;
            text = error.status === 500 ? '服务配置不完整，请联系管理员。' : error.message;
        }
    }
    // Keep each short link intact when splitting a long reply.
    while (text.length > TELEGRAM_MESSAGE_LIMIT) {
        const end = text.lastIndexOf('\n', TELEGRAM_MESSAGE_LIMIT);
        if (end <= 0) throw new HttpError('Telegram reply exceeds the message limit.', 502);
        await send(env, message.chat.id, message.message_id, text.slice(0, end));
        text = text.slice(end + 1);
    }
    await send(env, message.chat.id, message.message_id, text);
    return reply('OK');
}
