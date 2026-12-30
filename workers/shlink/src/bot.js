import { HttpError, reply, required, httpsBase, config, segments, allowed, apiRoot, upstream, readJson, safeEqual, rawLink, encodePath, isPrivateHost } from './common.js';
import { repositoryInfo, giteaHeaders } from './raw.js';

const HELP = '发送一个或多个 HTTP/HTTPS 链接（每行一条，最多 5 条）生成短链。普通网址已有自定义短链时会列出全部。\n公开 Gitea / Raw 文件使用文件名作为短码，私库默认生成随机短码并自动携带 Raw Token。\n指定名称：/short 新名称 链接\n查询短链：/info 短码或短链\n更新目标：/update 短码或短链 新链接（支持多行批量，最多 5 条）\n刷新全部私库 Token：/update all\n切换跳转模式（可回复短链消息）：/proxy、/redirect、/auto、/mode\n删除短链：/del 短码或短链';
const RAW_NAMED_TAG = 'gitea-raw-named';
const RAW_PRIVATE_AUTO_TAG = 'gitea-raw-private-auto';
const URL_NAMED_TAG = 'telegram-url-named';
const PROXY_MODES = new Set(['auto', 'proxy', 'redirect']);
const PROXY_MODE_LABELS = { auto: '自动 (auto)', proxy: '反代不跳转 (proxy)', redirect: '直接跳转 (redirect)' };
const TELEGRAM_MESSAGE_LIMIT = 4096;
const PROBE_CONCURRENCY = 5;
const REFRESH_CONCURRENCY = 10;
const MAX_LOOKUP_PAGES_FIRST = 3;
const MAX_LOOKUP_PAGES_ALL = 5;
const MAX_REFRESH_PAGES = 100;
const MAX_REFRESH_UPDATES = 40;
const MAX_BATCH_URLS = 5;
const PROBE_TIMEOUT_MS = 15000;
const MAX_PROBE_REDIRECTS = 5;
const PROBE_USER_AGENT = 'Mozilla/5.0 (compatible; ShlinkReachabilityCheck/1.0)';
function rtCode(text) {
    return { type: 'code', text: String(text || '') };
}
function rtUrl(url, text) {
    return url ? { type: 'url', text, url } : text;
}
function blkHeading(text, size = 4) {
    return { type: 'heading', size, text };
}
function blkP(text) {
    return { type: 'paragraph', text };
}
function blkList(items) {
    return { type: 'list', items: items.map(item => ({ blocks: [blkP(item)] })) };
}
function blkDetails(summary, blocks) {
    return { type: 'details', summary, blocks };
}
function btnUrl(text, url, style) {
    if (!url) return null;
    const btn = { text, url };
    if (style) btn.style = style;
    return btn;
}
function btnCopy(text, value, style) {
    const copy = String(value || '');
    if (!copy || copy.length > 256) return null;
    const btn = { text, copy_text: { text: copy } };
    if (style) btn.style = style;
    return btn;
}
function rtCopyBtn(label, value) {
    const button = btnCopy(label, value);
    return button ? { type: 'button', button } : null;
}
function blkButtons(buttons) {
    const valid = buttons.filter(Boolean);
    return valid.length ? { type: 'buttons', buttons: valid } : null;
}
async function sendRich(env, chatId, messageId, blocks, fallbackText) {
    const token = required(env, 'TELEGRAM_BOT_TOKEN');
    const url = `https://api.telegram.org/bot${token}/sendRichMessage`;
    const body = JSON.stringify({
        chat_id: chatId,
        rich_message: { blocks, skip_entity_detection: true },
        reply_parameters: { message_id: messageId, allow_sending_without_reply: true }
    });
    try {
        const response = await upstream(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
        if (response.ok) {
            const data = await readJson(response, 'Telegram');
            if (data?.ok) return;
        } else {
            await response.body?.cancel();
        }
    } catch {
        // Fall back to plain sendMessage below.
    }
    await send(env, chatId, messageId, fallbackText);
}
function buildRichFromResult(trimmed, text) {
    const lines = String(text || '').split('\n').filter(Boolean);
    if (!trimmed || /^\/(start|help)(?:@\w+)?(?:\s|$)/.test(trimmed)) {
        return [
            blkHeading('🔗 Shlink 短链助手', 4),
            blkP('发送一个或多个 HTTP/HTTPS 链接（每行一条，最多 5 条）生成短链。公开 Gitea / Raw 文件使用文件名作为短码，私库默认生成随机短码并自动携带 Raw Token。'),
            blkList([
                ['指定名称：', rtCode('/short 新名称 链接')],
                ['查询短链：', rtCode('/info 短码或短链')],
                ['更新目标：', rtCode('/update 短码或短链 新链接')],
                ['刷新私库 Token：', rtCode('/update all')],
                ['切换跳转（可回复短链）：', rtCode('/proxy /redirect /auto /mode')],
                ['删除短链：', rtCode('/del 短码或短链')]
            ])
        ];
    }
    if (/^\/info(?:@\w+)?(?:\s|$)/u.test(trimmed) && lines[0]?.startsWith('短链：')) {
        const shortUrlVal = lines[0].slice(3).trim();
        const items = lines.map(ln => {
            const idx = ln.indexOf('：');
            if (idx > 0) {
                const k = ln.slice(0, idx + 1);
                const v = ln.slice(idx + 1).trim();
                return k === '短链：' ? [k, rtUrl(v, rtCode(v))] : [k, rtCode(v)];
            }
            return ln;
        });
        return [
            blkHeading('ℹ️ 短链信息', 4),
            blkList(items),
            blkButtons([btnCopy('复制短链', shortUrlVal, 'primary'), btnUrl('打开短链', shortUrlVal)])
        ].filter(Boolean);
    }
    if (/^\/update(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        if (lines.length === 1 && lines[0].startsWith('已更新：')) {
            const u = lines[0].slice(4).trim();
            return [
                blkHeading('♻️ 短链已更新', 4),
                blkP(rtUrl(u, rtCode(u))),
                blkButtons([btnCopy('复制短链', u, 'primary'), btnUrl('打开短链', u)])
            ].filter(Boolean);
        }
        if (lines.length === 1 && /Token|私库/.test(lines[0])) {
            return [blkHeading('🔑 私库 Token 刷新', 4), blkP(lines[0])];
        }
        const items = lines.map(ln => {
            if (ln.startsWith('已更新：')) {
                const u = ln.slice(4).trim();
                return ['✅ ', rtUrl(u, rtCode(u)), ' ', rtCopyBtn('复制', u)].filter(Boolean);
            }
            return `❌ ${ln.replace(/^失败：/, '')}`;
        });
        const lst = blkList(items);
        return [blkHeading(`♻️ 批量更新（${items.length} 条）`, 4), items.length > 5 ? blkDetails(`更新明细（${items.length} 条）`, [lst]) : lst];
    }
    if (/^\/(proxy|redirect|auto|mode)(?:@\w+)?(?:\s|$)/u.test(trimmed) && lines[0]?.startsWith('短链：')) {
        const shortUrlVal = lines[0].slice(3).trim();
        const items = lines.map(ln => {
            const idx = ln.indexOf('：');
            if (idx > 0) {
                const k = ln.slice(0, idx + 1);
                const v = ln.slice(idx + 1).trim();
                return k === '短链：' ? [k, rtUrl(v, rtCode(v))] : [k, rtCode(v)];
            }
            return ln;
        });
        return [
            blkHeading('🔀 跳转模式已更新', 4),
            blkList(items),
            blkButtons([btnCopy('复制短链', shortUrlVal, 'primary'), btnUrl('打开短链', shortUrlVal)])
        ].filter(Boolean);
    }
    if (/^\/del(?:@\w+)?(?:\s|$)/u.test(trimmed) && lines[0]?.startsWith('已删除：')) {
        return [blkHeading('🗑 短链已删除', 4), blkP(['短码：', rtCode(lines[0].slice(4).trim())])];
    }
    if (lines.length === 1 && /^https:\/\//.test(lines[0])) {
        const u = lines[0].trim();
        return [
            blkHeading('🔗 短链已生成', 4),
            blkP(rtCode(u)),
            blkButtons([btnCopy('复制短链', u, 'primary'), btnUrl('打开短链', u)])
        ].filter(Boolean);
    }
    if (lines.length > 1 && lines.some(ln => /^https:\/\//.test(ln))) {
        const items = lines.map(ln => /^https:\/\//.test(ln) ? ['✅ ', rtUrl(ln, rtCode(ln)), ' ', rtCopyBtn('复制', ln)].filter(Boolean) : `❌ ${ln.replace(/^失败：/, '')}`);
        const lst = blkList(items);
        return [
            blkHeading(`🔗 短链结果（${items.length} 条）`, 4),
            items.length > 5 ? blkDetails(`查看全部（${items.length} 条）`, [lst]) : lst
        ];
    }
    return [blkHeading('⚠️ 操作失败', 4), blkP(text)];
}
async function send(env, chatId, messageId, text) {
    const token = required(env, 'TELEGRAM_BOT_TOKEN');
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const body = JSON.stringify({
        chat_id: chatId, text, link_preview_options: { is_disabled: true },
        reply_parameters: { message_id: messageId, allow_sending_without_reply: true }
    });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const response = await upstream(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
            if (!response.ok) {
                await response.body?.cancel();
                if (attempt === 0) continue;
                throw new HttpError('Telegram reply failed.', 502);
            }
            if ((await readJson(response, 'Telegram'))?.ok) return;
            if (attempt === 0) continue;
            throw new HttpError('Telegram reply failed.', 502);
        } catch (error) {
            if (attempt === 0) continue;
            throw error;
        }
    }
}
function convertedLink(env, repo, file, ref, defaultBranch, requiresAuth) {
    const target = new URL(rawLink(env, repo, file, ref, defaultBranch));
    if (requiresAuth) target.searchParams.set('token', required(env, 'TOKEN'));
    return { longUrl: target.href, private: requiresAuth, rawFile: true };
}
async function probeGiteaRaw(cfg, repo, file, ref, env, requiresAuth) {
    const target = new URL(`${apiRoot(cfg, repo)}/raw/${encodePath(file)}`);
    target.searchParams.set('ref', ref);
    const headers = { ...giteaHeaders(env, requiresAuth), Accept: '*/*', Range: 'bytes=0-0' };
    const response = await upstream(target.href, { method: 'GET', headers });
    await response.body?.cancel();
    if (response.status === 404) throw new HttpError('Gitea 上找不到该文件，未生成短链。', 404);
    if (!response.ok && response.status !== 206 && response.status !== 416) {
        throw new HttpError('Gitea 文件可达性检查失败。', 502);
    }
}
function assertSafeProbeUrl(url, blockedHosts) {
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
        throw new HttpError('不允许探测内网、本地或内部服务地址。');
    }
    if (isPrivateHost(url.hostname) || blockedHosts.has(url.hostname.toLowerCase())) {
        throw new HttpError('不允许探测内网、本地或内部服务地址。');
    }
}
async function fetchProbe(targetHref, method) {
    const headers = { 'User-Agent': PROBE_USER_AGENT, Accept: '*/*' };
    if (method === 'GET') headers.Range = 'bytes=0-0';
    try {
        return await fetch(targetHref, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    } catch {
        throw new HttpError('原始链接无法访问或连接超时。', 502);
    }
}
function nextRedirectUrl(response, current, hop) {
    if (hop === MAX_PROBE_REDIRECTS) throw new HttpError('原始链接重定向次数过多。', 502);
    const location = response.headers.get('Location');
    if (!location) throw new HttpError('原始链接重定向地址无效。', 502);
    try {
        return new URL(location, current);
    } catch {
        throw new HttpError('原始链接重定向地址无效。', 502);
    }
}
async function probeExternalUrl(urlString, env) {
    const blockedHosts = new Set();
    for (const key of ['SHLINK_API_URL', 'GITEA_URL', 'RAW_BASE_URL']) {
        if (typeof env[key] === 'string' && env[key].trim()) {
            try { blockedHosts.add(new URL(httpsBase(env[key])).hostname.toLowerCase()); } catch { /* ignore invalid optional config */ }
        }
    }
    let current = new URL(urlString);
    for (let hop = 0; hop <= MAX_PROBE_REDIRECTS; hop++) {
        assertSafeProbeUrl(current, blockedHosts);
        let response = await fetchProbe(current.href, 'HEAD');
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            await response.body?.cancel();
            current = nextRedirectUrl(response, current, hop);
            continue;
        }
        if ([400, 403, 405, 500, 501].includes(response.status)) {
            await response.body?.cancel();
            response = await fetchProbe(current.href, 'GET');
            if ([301, 302, 303, 307, 308].includes(response.status)) {
                await response.body?.cancel();
                current = nextRedirectUrl(response, current, hop);
                continue;
            }
        }
        const status = response.status;
        const cfMitigated = response.headers.get('cf-mitigated');
        await response.body?.cancel();
        if ((status >= 200 && status < 300) || status === 304 || status === 401 || status === 403 || status === 416 || status === 429 || (status === 503 && Boolean(cfMitigated))) {
            return;
        }
        if (status === 404 || status === 410) throw new HttpError(`原始链接不可达（HTTP ${status}）。`, 404);
        throw new HttpError(`原始链接不可达（HTTP ${status}）。`, 502);
    }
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
        await probeExternalUrl(url.href, env);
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
        const filePath = files.join('/');
        const result = convertedLink(env, repo, filePath, ref, info.defaultBranch, info.requiresAuth);
        await probeGiteaRaw(cfg, repo, filePath, ref, env, info.requiresAuth);
        return result;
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
        // In Git, no branch can use an existing branch name as a slash prefix,
        // so a default-branch prefix resolves immediately without extra API calls.
        const defaultParts = kind === 'branch' ? info.defaultBranch.split('/') : null;
        if (defaultParts && tail.length > defaultParts.length && defaultParts.every((part, idx) => tail[idx] === part)) {
            ref = info.defaultBranch;
            file = tail.slice(defaultParts.length).join('/');
        } else {
            // Gitea resolves slash-containing refs by longest matching ref name.
            // Bound probes so malicious/deep paths cannot exhaust subrequest limits.
            if (tail.length > 21) throw new HttpError('路径过深，请使用提交链接。');
            const endpoint = kind === 'branch' ? 'branches' : 'tags';
            const headers = giteaHeaders(env, info.requiresAuth);
            const root = apiRoot(cfg, repo);
            for (let start = tail.length - 1; start > 0 && !ref; start -= PROBE_CONCURRENCY) {
                const indices = [];
                for (let i = start; i > Math.max(0, start - PROBE_CONCURRENCY); i--) indices.push(i);
                const results = await Promise.all(indices.map(async i => {
                    const candidate = tail.slice(0, i).join('/');
                    const response = await upstream(`${root}/${endpoint}/${encodeURIComponent(candidate)}`, { headers });
                    await response.body?.cancel();
                    return { i, candidate, ok: response.ok, status: response.status };
                }));
                const hit = results.find(r => r.ok);
                if (hit) { ref = hit.candidate; file = tail.slice(hit.i).join('/'); break; }
                if (results.some(r => r.status !== 404)) throw new HttpError('Gitea 分支或标签查询失败。', 502);
            }
            if (!ref) throw new HttpError('找不到对应分支或标签。', 404);
        }
    }
    if (kind === 'tag') ref = `refs/tags/${ref}`;
    const result = convertedLink(env, repo, file, ref, kind === 'branch' ? info.defaultBranch : null, info.requiresAuth);
    await probeGiteaRaw(cfg, repo, file, ref, env, info.requiresAuth);
    return result;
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
    try { result = new URL(data?.shortUrl); } catch { throw new HttpError('Shlink 未返回有效短链。', 502); }
    if (result.protocol !== 'https:' || result.username || result.password) throw new HttpError('Shlink 未返回有效 HTTPS 短链。', 502);
    return result.href;
}
async function existingNamed(longUrl, base, headers, tag, firstOnly) {
    const matches = new Set();
    const maxPages = firstOnly ? MAX_LOOKUP_PAGES_FIRST : MAX_LOOKUP_PAGES_ALL;
    for (let page = 1; ; page++) {
        const query = new URLSearchParams({ searchTerm: longUrl, 'tags[]': tag, itemsPerPage: '100', orderBy: 'dateCreated-DESC', page: String(page) });
        const response = await upstream(`${base}/rest/v3/short-urls?${query}`, { headers });
        if (!response.ok) {
            await response.body?.cancel();
            throw new HttpError('Shlink 已有短链查询失败。', 502);
        }
        const data = (await readJson(response, 'Shlink'))?.shortUrls;
        if (!Array.isArray(data?.data) || !Number.isInteger(data.pagination?.pagesCount) || data.pagination.pagesCount < 0) throw new HttpError('Shlink 短链查询响应无效。', 502);
        for (const item of data.data) {
            if (item.longUrl !== longUrl) continue;
            const link = shortUrl(item);
            if (firstOnly) return link;
            matches.add(link);
        }
        if (page >= data.pagination.pagesCount) return [...matches].join('\n');
        if (page >= maxPages) throw new HttpError('匹配记录过多，请发送：/short 新名称 链接');
    }
}
function shlinkConfig(env) {
    return {
        base: httpsBase(required(env, 'SHLINK_API_URL')),
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': required(env, 'SHLINK_API_KEY') }
    };
}
export function resolveSlug(input, env) {
    if (typeof input !== 'string' || !input.trim()) throw new HttpError('请提供有效的短码或短链。');
    let slug = input.trim();
    if (/^https?:\/\//i.test(slug)) {
        let parsed;
        try { parsed = new URL(slug); } catch { throw new HttpError('请提供有效的短码或短链。'); }
        const base = new URL(httpsBase(required(env, 'SHLINK_API_URL')));
        const prefix = base.pathname.replace(/\/$/, '');
        if (parsed.origin !== base.origin || !parsed.pathname.startsWith(`${prefix}/`)) {
            throw new HttpError('仅支持配置的 Shlink 短链地址。');
        }
        const parts = segments(parsed.pathname.slice(prefix.length));
        if (parts.length !== 1) throw new HttpError('请提供有效的短码或短链。');
        slug = parts[0];
    }
    return shortName('https://placeholder.invalid/x', slug);
}
function redactRawToken(longUrl, env) {
    if (typeof longUrl !== 'string') return '';
    try {
        const parsed = new URL(longUrl);
        const rawBase = new URL(httpsBase(required(env, 'RAW_BASE_URL')));
        if (parsed.origin === rawBase.origin && parsed.searchParams.has('token')) {
            parsed.searchParams.set('token', '***');
            return parsed.href;
        }
        return parsed.href;
    } catch { return longUrl; }
}
function formatProxyMode(proxyMode, proxyActive) {
    const label = PROXY_MODE_LABELS[proxyMode] || String(proxyMode);
    return typeof proxyActive === 'boolean' ? `${label} · 当前${proxyActive ? '反代中' : '跳转中'}` : label;
}
function collectStrings(node, out, depth = 0) {
    if (node == null || depth > 12 || out.length >= 200) return;
    if (typeof node === 'string') { out.push(node); return; }
    if (Array.isArray(node)) {
        for (const item of node) collectStrings(item, out, depth + 1);
        return;
    }
    if (typeof node === 'object') {
        for (const value of Object.values(node)) collectStrings(value, out, depth + 1);
    }
}
function extractShortUrlsFromMessage(replyMessage, env) {
    if (!replyMessage || typeof replyMessage !== 'object') return [];
    const strings = [];
    for (const field of [replyMessage.text, replyMessage.caption, replyMessage.entities, replyMessage.caption_entities, replyMessage.reply_markup, replyMessage.rich_message]) {
        collectStrings(field, strings);
    }
    const slugs = new Set();
    const urlPattern = /https?:\/\/[^\s<>'"`)\]]+/gi;
    for (const text of strings) {
        for (const match of text.matchAll(urlPattern)) {
            const candidate = match[0].replace(/[.,;!?）)】]+$/u, '');
            try { slugs.add(resolveSlug(candidate, env)); } catch { /* ignore non-Shlink URLs */ }
        }
    }
    return [...slugs];
}
function resolveTargetSlug(arg, replyMessage, env, usageError) {
    if (arg) return resolveSlug(arg, env);
    const slugs = extractShortUrlsFromMessage(replyMessage, env);
    if (slugs.length === 1) return slugs[0];
    if (slugs.length > 1) throw new HttpError('所回复消息包含多条短链，请明确指定短码或短链。');
    throw new HttpError(usageError);
}
export async function setProxyMode(input, mode, env) {
    const proxyMode = String(mode || '').trim().toLowerCase();
    if (!PROXY_MODES.has(proxyMode)) throw new HttpError('模式仅支持 auto、proxy 或 redirect。');
    const slug = resolveSlug(input, env);
    const { base, headers } = shlinkConfig(env);
    const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(slug)}`, {
        method: 'PATCH', headers,
        body: JSON.stringify({ proxyMode })
    });
    if (response.status === 404) {
        await response.body?.cancel();
        throw new HttpError(`短链「${slug}」不存在。`, 404);
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new HttpError('Shlink 跳转模式更新失败。', 502);
    }
    const data = await readJson(response, 'Shlink');
    return `短链：${shortUrl(data)}\n模式：${formatProxyMode(data?.proxyMode ?? proxyMode, data?.proxyActive)}`;
}
export async function toggleProxyMode(input, env) {
    const slug = resolveSlug(input, env);
    const { base, headers } = shlinkConfig(env);
    const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(slug)}`, { headers });
    if (response.status === 404) {
        await response.body?.cancel();
        throw new HttpError(`短链「${slug}」不存在。`, 404);
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new HttpError('Shlink 短链查询失败。', 502);
    }
    const data = await readJson(response, 'Shlink');
    const nextMode = typeof data?.proxyActive === 'boolean'
        ? (data.proxyActive ? 'redirect' : 'proxy')
        : (data?.proxyMode === 'proxy' ? 'redirect' : 'proxy');
    return setProxyMode(slug, nextMode, env);
}
export async function shortInfo(input, env) {
    const slug = resolveSlug(input, env);
    const { base, headers } = shlinkConfig(env);
    const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(slug)}`, { headers });
    if (response.status === 404) {
        await response.body?.cancel();
        throw new HttpError(`短链「${slug}」不存在。`, 404);
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new HttpError('Shlink 短链查询失败。', 502);
    }
    const data = await readJson(response, 'Shlink');
    const link = shortUrl(data);
    const visits = data?.visitsSummary?.total ?? data?.visitsCount ?? 0;
    const lines = [
        `短链：${link}`,
        `目标：${redactRawToken(data?.longUrl, env)}`,
        `访问：${visits} 次`
    ];
    if (typeof data?.proxyMode === 'string' && data.proxyMode) lines.push(`模式：${formatProxyMode(data.proxyMode, data?.proxyActive)}`);
    if (typeof data?.dateCreated === 'string' && data.dateCreated) lines.push(`创建：${data.dateCreated}`);
    return lines.join('\n');
}
export async function updateShort(input, targetUrl, env) {
    const slug = resolveSlug(input, env);
    const link = await convert(targetUrl, env);
    const { base, headers } = shlinkConfig(env);
    const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(slug)}`, {
        method: 'PATCH', headers,
        body: JSON.stringify({ longUrl: link.longUrl, forwardQuery: link.rawFile })
    });
    if (response.status === 404) {
        await response.body?.cancel();
        throw new HttpError(`短链「${slug}」不存在。`, 404);
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new HttpError('Shlink 短链更新失败。', 502);
    }
    const data = await readJson(response, 'Shlink');
    return `已更新：${shortUrl(data)}`;
}
export async function refreshPrivateTokens(env) {
    const newToken = required(env, 'TOKEN');
    const rawBase = new URL(httpsBase(required(env, 'RAW_BASE_URL')));
    const { base, headers } = shlinkConfig(env);
    const pending = [];
    let checked = 0;
    let skipped = 0;
    let hasMore = false;
    for (let page = 1; page <= MAX_REFRESH_PAGES && !hasMore; page++) {
        const query = new URLSearchParams({ searchTerm: rawBase.origin, itemsPerPage: '100', orderBy: 'dateCreated-DESC', page: String(page) });
        const response = await upstream(`${base}/rest/v3/short-urls?${query}`, { headers });
        if (!response.ok) {
            await response.body?.cancel();
            throw new HttpError('Shlink 短链列表查询失败。', 502);
        }
        const data = (await readJson(response, 'Shlink'))?.shortUrls;
        if (!Array.isArray(data?.data) || !Number.isInteger(data.pagination?.pagesCount) || data.pagination.pagesCount < 0) {
            throw new HttpError('Shlink 短链查询响应无效。', 502);
        }
        for (const item of data.data) {
            if (typeof item?.shortCode !== 'string' || typeof item?.longUrl !== 'string') continue;
            let parsed;
            try { parsed = new URL(item.longUrl); } catch { continue; }
            if (parsed.origin !== rawBase.origin || !parsed.searchParams.has('token')) continue;
            checked++;
            if (parsed.searchParams.get('token') === newToken) {
                skipped++;
                continue;
            }
            if (pending.length >= MAX_REFRESH_UPDATES) {
                hasMore = true;
                break;
            }
            parsed.searchParams.set('token', newToken);
            pending.push({ shortCode: item.shortCode, longUrl: parsed.href });
        }
        if (page >= data.pagination.pagesCount) break;
    }
    if (!pending.length) return `所有私库短链均已是最新 Token（共检查 ${checked} 条）。`;
    let updated = 0;
    let failed = 0;
    for (let i = 0; i < pending.length; i += REFRESH_CONCURRENCY) {
        const batch = pending.slice(i, i + REFRESH_CONCURRENCY);
        const results = await Promise.all(batch.map(async item => {
            try {
                const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(item.shortCode)}`, {
                    method: 'PATCH', headers,
                    body: JSON.stringify({ longUrl: item.longUrl })
                });
                await response.body?.cancel();
                return response.ok;
            } catch { return false; }
        }));
        for (const ok of results) ok ? updated++ : failed++;
    }
    const parts = [`已更新 ${updated} 条私库短链`];
    if (skipped) parts.push(`跳过 ${skipped} 条已是最新`);
    if (failed) parts.push(`失败 ${failed} 条`);
    const suffix = hasMore ? `（单次上限 ${MAX_REFRESH_UPDATES} 条，请再次发送 /update all 继续刷新剩余短链）` : '';
    return `${parts.join('，')}。${suffix}`;
}
export async function deleteShort(input, env) {
    const slug = resolveSlug(input, env);
    const { base, headers } = shlinkConfig(env);
    const response = await upstream(`${base}/rest/v3/short-urls/${encodeURIComponent(slug)}`, { method: 'DELETE', headers });
    await response.body?.cancel();
    if (response.status === 404) throw new HttpError(`短链「${slug}」不存在。`, 404);
    if (!response.ok) throw new HttpError('Shlink 短链删除失败。', 502);
    return `已删除：${slug}`;
}
export async function shorten(longUrl, env, requested, rawFile = true, isPrivate = false) {
    const { base, headers } = shlinkConfig(env);
    const namedTag = rawFile ? RAW_NAMED_TAG : URL_NAMED_TAG;
    if (requested === undefined) {
        if (rawFile && isPrivate) {
            const [existingNamedMatch, existingPrivateAuto] = await Promise.all([
                existingNamed(longUrl, base, headers, namedTag, true),
                existingNamed(longUrl, base, headers, RAW_PRIVATE_AUTO_TAG, true)
            ]);
            if (existingNamedMatch) return existingNamedMatch;
            if (existingPrivateAuto) return existingPrivateAuto;
        } else {
            const existingNamedMatch = await existingNamed(longUrl, base, headers, namedTag, rawFile);
            if (existingNamedMatch) return existingNamedMatch;
        }
    }
    const useFilenameSlug = rawFile && !isPrivate;
    const customSlug = useFilenameSlug || requested !== undefined ? shortName(longUrl, requested) : undefined;
    const payload = { longUrl, customSlug, findIfExists: true, crawlable: false, forwardQuery: rawFile };
    if (rawFile) {
        payload.tags = ['gitea-raw', customSlug === undefined ? RAW_PRIVATE_AUTO_TAG : namedTag];
    } else {
        // Supply a title so Shlink does not fetch the submitted URL to resolve it.
        payload.title = new URL(longUrl).hostname;
        payload.tags = [customSlug === undefined ? 'telegram-url-auto' : namedTag];
    }
    const response = await upstream(`${base}/rest/v3/short-urls`, {
        method: 'POST', headers,
        body: JSON.stringify(payload)
    });
    if (!response.ok) {
        if (response.status === 400 || response.status === 409) {
            const problem = await readJson(response, 'Shlink');
            if (problem?.type === 'https://shlink.io/api/error/non-unique-slug') throw new HttpError(`短链名称「${customSlug}」已被占用，未修改原链接。请发送：/short 新名称 链接`, 409);
        } else {
            await response.body?.cancel();
        }
        throw new HttpError('Shlink 短链生成失败。', 502);
    }
    const data = await readJson(response, 'Shlink');
    return shortUrl(data);
}
async function handleText(trimmed, env, replyMessage = null) {
    if (!trimmed || /^\/(start|help)(?:@\w+)?(?:\s|$)/.test(trimmed)) return HELP;
    if (/^\/short(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        const command = trimmed.match(/^\/short(?:@\w+)?\s+(\S+)\s+(\S+)$/u);
        if (!command) throw new HttpError('用法：/short 新名称 链接');
        const link = await convert(command[2], env);
        return shorten(link.longUrl, env, command[1], link.rawFile, link.private);
    }
    const modeCmd = trimmed.match(/^\/(proxy|redirect|auto)(?:@\w+)?(?:\s+(\S+))?$/u);
    if (modeCmd) {
        const slug = resolveTargetSlug(modeCmd[2], replyMessage, env, `用法：/${modeCmd[1]} 短码或短链（或回复短链消息）`);
        return setProxyMode(slug, modeCmd[1].toLowerCase(), env);
    }
    if (/^\/mode(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        const parts = trimmed.replace(/^\/mode(?:@\w+)?/u, '').trim().split(/\s+/).filter(Boolean);
        if (!parts.length) {
            const slug = resolveTargetSlug(null, replyMessage, env, '用法：/mode [短码或短链] [auto|proxy|redirect]（或回复短链消息）');
            return toggleProxyMode(slug, env);
        }
        if (parts.length === 1) {
            const lower = parts[0].toLowerCase();
            if (PROXY_MODES.has(lower)) {
                const slug = resolveTargetSlug(null, replyMessage, env, `用法：/mode 短码或短链 ${lower}（或回复短链消息）`);
                return setProxyMode(slug, lower, env);
            }
            return toggleProxyMode(parts[0], env);
        }
        if (parts.length === 2) return setProxyMode(parts[0], parts[1], env);
        throw new HttpError('用法：/mode [短码或短链] [auto|proxy|redirect]');
    }
    if (/^\/info(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        const command = trimmed.match(/^\/info(?:@\w+)?(?:\s+(\S+))?$/u);
        if (!command) throw new HttpError('用法：/info 短码或短链');
        const slug = resolveTargetSlug(command[1], replyMessage, env, '用法：/info 短码或短链（或回复短链消息）');
        return shortInfo(slug, env);
    }
    if (/^\/update(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        const entries = trimmed.split(/\r?\n/)
            .map(line => line.trim().replace(/^\/update(?:@\w+)?(?:\s+|$)/u, '').trim())
            .filter(Boolean);
        if (!entries.length) throw new HttpError('用法：/update 短码或短链 新链接（支持多行批量，最多 5 条）');
        if (entries.length === 1) {
            if (/^all$/i.test(entries[0])) return refreshPrivateTokens(env);
            const pair = entries[0].match(/^(\S+)\s+(\S+)$/u);
            if (!pair) throw new HttpError('用法：/update 短码或短链 新链接（或 /update all）');
            return updateShort(pair[1], pair[2], env);
        }
        if (entries.length > MAX_BATCH_URLS) throw new HttpError(`单次最多批量更新 ${MAX_BATCH_URLS} 条短链。`);
        const results = await Promise.all(entries.map(async entry => {
            try {
                const pair = entry.match(/^(\S+)\s+(\S+)$/u);
                if (!pair) throw new HttpError('格式应为：短码或短链 新链接');
                return await updateShort(pair[1], pair[2], env);
            } catch (error) {
                if (!(error instanceof HttpError)) throw error;
                return `失败：${error.status === 500 ? '服务配置不完整，请联系管理员。' : error.message}`;
            }
        }));
        return results.join('\n');
    }
    if (/^\/del(?:@\w+)?(?:\s|$)/u.test(trimmed)) {
        const command = trimmed.match(/^\/del(?:@\w+)?(?:\s+(\S+))?$/u);
        if (!command) throw new HttpError('用法：/del 短码或短链');
        const slug = resolveTargetSlug(command[1], replyMessage, env, '用法：/del 短码或短链（或回复短链消息）');
        return deleteShort(slug, env);
    }
    const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length === 1) {
        const link = await convert(lines[0], env);
        return shorten(link.longUrl, env, undefined, link.rawFile, link.private);
    }
    if (lines.length > MAX_BATCH_URLS) throw new HttpError(`单次最多批量处理 ${MAX_BATCH_URLS} 条链接。`);
    const results = await Promise.all(lines.map(async line => {
        try {
            const link = await convert(line, env);
            return await shorten(link.longUrl, env, undefined, link.rawFile, link.private);
        } catch (error) {
            if (!(error instanceof HttpError)) throw error;
            return `失败：${error.status === 500 ? '服务配置不完整，请联系管理员。' : error.message}`;
        }
    }));
    return results.join('\n');
}
async function processMessage(message, env) {
    const trimmed = typeof message.text === 'string' ? message.text.trim() : '';
    let text;
    try {
        text = await handleText(trimmed, env, message.reply_to_message);
    } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        text = error.status === 500 ? '服务配置不完整，请联系管理员。' : error.message;
    }
    let richBlocks;
    try {
        richBlocks = buildRichFromResult(trimmed, text);
    } catch {
        richBlocks = null;
    }
    if (richBlocks && richBlocks.length) {
        await sendRich(env, message.chat.id, message.message_id, richBlocks, text.slice(0, TELEGRAM_MESSAGE_LIMIT));
        return;
    }
    // Keep each short link intact when splitting a long reply.
    while (text.length > TELEGRAM_MESSAGE_LIMIT) {
        const end = text.lastIndexOf('\n', TELEGRAM_MESSAGE_LIMIT);
        if (end <= 0) throw new HttpError('Telegram reply exceeds the message limit.', 502);
        await send(env, message.chat.id, message.message_id, text.slice(0, end));
        text = text.slice(end + 1);
    }
    await send(env, message.chat.id, message.message_id, text);
}
export async function webhook(request, env, ctx) {
    if (request.method !== 'POST') return reply('Method Not Allowed', 405);
    if (!await safeEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), required(env, 'TELEGRAM_WEBHOOK_SECRET'))) return reply('Unauthorized.', 401);
    let update;
    try { update = await request.json(); } catch { throw new HttpError('Invalid Telegram update.'); }
    const message = update?.message;
    const ids = required(env, 'ALLOWED_TELEGRAM_USER_IDS').split(',').map(id => id.trim());
    if (!ids.every(id => /^\d+$/.test(id))) throw new HttpError('Invalid Telegram user allowlist.', 500);
    if (!message || message.chat?.type !== 'private' || !ids.includes(String(message.from?.id))) return reply('OK');
    const task = processMessage(message, env).catch(error => {
        console.error(JSON.stringify({ level: 'error', event: 'webhook_async_error', errorName: error?.name || 'Error' }));
    });
    if (ctx?.waitUntil) {
        ctx.waitUntil(task);
    } else {
        await task;
    }
    return reply('OK');
}
