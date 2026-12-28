export class HttpError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}
export const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Range, Content-Type, If-None-Match, If-Modified-Since',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag, Last-Modified',
    'Access-Control-Max-Age': '86400'
};
export function reply(text, status = 200) {
    return new Response(text, { status, headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
export function required(env, key) {
    if (typeof env[key] !== 'string' || !env[key].trim()) throw new HttpError(`Missing configuration: ${key}`, 500);
    return env[key].trim();
}
const httpsBaseCache = new Map();
export function httpsBase(value) {
    const key = typeof value === 'string' ? value : '';
    const cached = key ? httpsBaseCache.get(key) : undefined;
    if (cached) return cached;
    let url;
    try { url = new URL(value); } catch { throw new HttpError('Invalid service URL.', 500); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new HttpError('Service URLs must use HTTPS without credentials or query parameters.', 500);
    const normalized = url.href.replace(/\/+$/, '');
    if (key) {
        if (httpsBaseCache.size >= 32) httpsBaseCache.clear();
        httpsBaseCache.set(key, normalized);
    }
    return normalized;
}
export function segments(path) {
    try {
        const parts = path.replace(/^\//, '').split('/').map(decodeURIComponent);
        if (parts.some(part => !part || part === '.' || part === '..' || /[/\\\x00-\x1f\x7f]/.test(part))) throw new Error();
        return parts;
    } catch { throw new HttpError('Invalid path.'); }
}
export const encodePath = path => path.split('/').map(encodeURIComponent).join('/');
const configCache = new Map();
export function config(env) {
    const cacheKey = `${env.GITEA_URL || ''}\0${env.GITEA_OWNER || ''}\0${env.ALLOWED_REPOSITORIES || ''}\0${env.PRIVATE_REPOSITORIES || ''}`;
    const cached = configCache.get(cacheKey);
    if (cached) return cached;
    const base = httpsBase(required(env, 'GITEA_URL'));
    const owner = required(env, 'GITEA_OWNER');
    let repos;
    try { repos = JSON.parse(required(env, 'ALLOWED_REPOSITORIES')); } catch { throw new HttpError('ALLOWED_REPOSITORIES must be a JSON array.', 500); }
    const name = value => typeof value === 'string' && /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
    if (!name(owner) || !Array.isArray(repos) || !repos.length || repos.some(repo => !name(repo))) throw new HttpError('Invalid owner or repository allowlist.', 500);
    let privateRepos = [];
    if (typeof env.PRIVATE_REPOSITORIES === 'string' && env.PRIVATE_REPOSITORIES.trim()) {
        try { privateRepos = JSON.parse(env.PRIVATE_REPOSITORIES); } catch { throw new HttpError('PRIVATE_REPOSITORIES must be a JSON array.', 500); }
        if (!Array.isArray(privateRepos) || privateRepos.some(repo => !name(repo))) throw new HttpError('Invalid private repository list.', 500);
    }
    const result = { base, owner, repos: new Set(repos), privateRepos: new Set(privateRepos) };
    if (configCache.size >= 16) configCache.clear();
    configCache.set(cacheKey, result);
    return result;
}
export function allowed(cfg, repo) {
    if (!cfg.repos.has(repo)) throw new HttpError('Repository not found.', 404);
}
export function apiRoot(cfg, repo) {
    return `${cfg.base}/api/v1/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(repo)}`;
}
export async function upstream(url, options = {}) {
    try {
        // Workers supports only follow/manual; reject redirects before forwarding credentials.
        const response = await fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(15000) });
        if (response.status >= 300 && response.status < 400 && response.status !== 304) {
            await response.body?.cancel();
            throw new Error('Upstream redirect rejected.');
        }
        return response;
    } catch { throw new HttpError('Upstream request failed or timed out.', 502); }
}
export async function readJson(response, service) {
    try { return await response.json(); } catch { throw new HttpError(`${service} returned invalid JSON.`, 502); }
}
const textEncoder = new TextEncoder();
const secretHashCache = new Map();
async function cachedHash(value) {
    const cached = secretHashCache.get(value);
    if (cached) return cached;
    const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
    if (secretHashCache.size >= 32) secretHashCache.clear();
    secretHashCache.set(value, digest);
    return digest;
}
export async function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
    const [aHash, bHash] = await Promise.all([
        crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
        cachedHash(b)
    ]);
    if (typeof crypto.subtle.timingSafeEqual === 'function') {
        return crypto.subtle.timingSafeEqual(aHash, bHash);
    }
    const left = new Uint8Array(aHash), right = new Uint8Array(bHash);
    let diff = 0;
    for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
    return diff === 0;
}
export function rawLink(env, repo, path, ref, defaultBranch) {
    const base = httpsBase(required(env, 'RAW_BASE_URL'));
    if (new URL(base).pathname !== '/') throw new HttpError('RAW_BASE_URL must not include a path.', 500);
    const url = new URL(`${base}/${encodeURIComponent(repo)}/${encodePath(path)}`);
    if (ref !== defaultBranch) url.searchParams.set('ref', ref);
    return url.href;
}
function isPrivateIpv4(a, b, c) {
    return a === 0
        || a === 10
        || (a === 100 && b >= 64 && b <= 127)
        || a === 127
        || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 0 && (c === 0 || c === 2))
        || (a === 192 && b === 168)
        || (a === 198 && (b === 18 || b === 19))
        || (a === 198 && b === 51 && c === 100)
        || (a === 203 && b === 0 && c === 113)
        || a >= 224;
}
export function isPrivateHost(hostname) {
    const host = typeof hostname === 'string' ? hostname.trim().toLowerCase().replace(/\.$/, '') : '';
    if (!host || host === 'localhost' || /\.(localhost|local|internal|home\.arpa)$/.test(host)) return true;
    if (host.startsWith('[') && host.endsWith(']')) {
        const ip = host.slice(1, -1);
        if (ip === '::' || ip === '::1' || /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip) || /^ff[0-9a-f]{2}:/.test(ip)) {
            return true;
        }
        const v4Dotted = ip.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (v4Dotted) return isPrivateIpv4(Number(v4Dotted[1]), Number(v4Dotted[2]), Number(v4Dotted[3]));
        const v4Hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (v4Hex) {
            const hi = parseInt(v4Hex[1], 16), lo = parseInt(v4Hex[2], 16);
            return isPrivateIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
        }
        const v4CompatDotted = ip.match(/^::(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (v4CompatDotted) return isPrivateIpv4(Number(v4CompatDotted[1]), Number(v4CompatDotted[2]), Number(v4CompatDotted[3]));
        const v4CompatHex = ip.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (v4CompatHex) {
            const hi = parseInt(v4CompatHex[1], 16), lo = parseInt(v4CompatHex[2], 16);
            return isPrivateIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
        }
        if (/^::[0-9a-f]{1,4}$/.test(ip) || /^64:ff9b::/.test(ip)) return true;
        return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) return isPrivateIpv4(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]));
    return !host.includes('.');
}
