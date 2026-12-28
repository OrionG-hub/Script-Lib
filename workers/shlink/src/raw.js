import { HttpError, cors, reply, config, segments, allowed, apiRoot, upstream, readJson, safeEqual, encodePath } from './common.js';

const MIME = {
    txt: 'text/plain', conf: 'text/plain', list: 'text/plain', rules: 'text/plain', ini: 'text/plain', toml: 'text/plain',
    yaml: 'text/yaml', yml: 'text/yaml', json: 'application/json', js: 'application/javascript', mjs: 'application/javascript',
    ts: 'application/typescript', css: 'text/css', html: 'text/html', htm: 'text/html', xml: 'application/xml', csv: 'text/csv', md: 'text/markdown'
};
export function giteaHeaders(env, authenticated) {
    const headers = { Accept: 'application/json', 'User-Agent': 'Cloudflare-Gitea-Raw-Proxy' };
    if (authenticated) headers.Authorization = `token ${env.GITEA_TOKEN}`;
    return headers;
}
const DEFAULT_REPO_INFO_TTL_SECONDS = 60;
const MAX_REPO_INFO_TTL_SECONDS = 300;
const repositoryInfoCache = new Map();
const repositoryInfoInflight = new Map();

function getRepoInfoTtlMs(env) {
    if (env.REPOSITORY_INFO_TTL === undefined || env.REPOSITORY_INFO_TTL === '') {
        return DEFAULT_REPO_INFO_TTL_SECONDS * 1000;
    }
    const parsed = Number(env.REPOSITORY_INFO_TTL);
    if (!Number.isFinite(parsed) || parsed < 0) {
        return DEFAULT_REPO_INFO_TTL_SECONDS * 1000;
    }
    return Math.min(parsed, MAX_REPO_INFO_TTL_SECONDS) * 1000;
}

// Repository metadata is cached per isolate with SWR (default 60s fresh, up to 5x stale-while-revalidate,
// configurable via REPOSITORY_INFO_TTL; 0 disables caching) and concurrent misses are deduplicated.
export async function repositoryInfo(cfg, repo, env, ctx = null) {
    allowed(cfg, repo);
    const knownPrivate = cfg.privateRepos?.has(repo) ?? false;
    if (knownPrivate && !env.GITEA_TOKEN) throw new HttpError('GITEA_TOKEN is required.', 502);
    const cacheKey = `${cfg.base}\u0000${cfg.owner}\u0000${repo}\u0000${knownPrivate ? 1 : 0}`;
    const inflightKey = `${cacheKey}\u0000${env.GITEA_TOKEN ? 1 : 0}`;
    const ttlMs = getRepoInfoTtlMs(env);
    const refresh = () => {
        if (ttlMs > 0 && repositoryInfoInflight.has(inflightKey)) {
            return repositoryInfoInflight.get(inflightKey);
        }
        const lookup = (async () => {
            const url = apiRoot(cfg, repo);
            let authenticated = knownPrivate;
            let response = await upstream(url, { headers: giteaHeaders(env, authenticated) });
            if (!authenticated && [401, 403, 404].includes(response.status) && env.GITEA_TOKEN) {
                await response.body?.cancel();
                authenticated = true;
                response = await upstream(url, { headers: giteaHeaders(env, true) });
            }
            if (!response.ok) {
                await response.body?.cancel();
                throw new HttpError(response.status === 404 ? 'Repository not found or inaccessible.' : 'Gitea repository lookup failed. Check GITEA_TOKEN.', response.status === 404 ? 404 : 502);
            }
            const data = await readJson(response, 'Gitea');
            if (typeof data?.default_branch !== 'string' || !data.default_branch) throw new HttpError('Gitea repository has no default branch.', 502);
            const requiresAuth = authenticated || data.private === true;
            if (requiresAuth && !env.GITEA_TOKEN) throw new HttpError('GITEA_TOKEN is required.', 502);
            const info = { defaultBranch: data.default_branch, requiresAuth };
            if (ttlMs > 0) {
                if (repositoryInfoCache.size >= 256) {
                    const oldest = repositoryInfoCache.keys().next().value;
                    if (oldest !== undefined) repositoryInfoCache.delete(oldest);
                }
                const ts = Date.now();
                repositoryInfoCache.set(cacheKey, {
                    value: info,
                    freshUntil: ts + ttlMs,
                    staleUntil: ts + Math.min(ttlMs * 5, 900_000)
                });
            }
            return info;
        })().finally(() => {
            repositoryInfoInflight.delete(inflightKey);
        });
        if (ttlMs > 0) repositoryInfoInflight.set(inflightKey, lookup);
        return lookup;
    };
    if (ttlMs > 0) {
        const cached = repositoryInfoCache.get(cacheKey);
        if (cached) {
            const now = Date.now();
            if (cached.value.requiresAuth && !env.GITEA_TOKEN) throw new HttpError('GITEA_TOKEN is required.', 502);
            if (now < cached.freshUntil) return cached.value;
            if (now < cached.staleUntil && ctx?.waitUntil) {
                ctx.waitUntil(refresh().catch(() => {}));
                return cached.value;
            }
            repositoryInfoCache.delete(cacheKey);
        }
    }
    return await refresh();
}
function etagMatches(ifNoneMatch, etag) {
    if (!ifNoneMatch || !etag) return false;
    const stripWeak = value => value.trim().replace(/^W\//, '');
    const target = stripWeak(etag);
    return ifNoneMatch.split(',').some(tag => {
        const candidate = tag.trim();
        return candidate === '*' || stripWeak(candidate) === target;
    });
}
function notModifiedResponse(headers) {
    const out = new Headers(cors);
    for (const name of ['ETag', 'Last-Modified', 'Cache-Control', 'X-Content-Type-Options']) {
        const value = headers.get(name);
        if (value) out.set(name, value);
    }
    return new Response(null, { status: 304, headers: out });
}
export async function raw(request, env, ctx, url = new URL(request.url)) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!['GET', 'HEAD'].includes(request.method)) return reply('Method Not Allowed', 405);
    if (url.pathname === '/') return reply('shlink OK\n/{repository}/{path}?ref={branch}');
    const [repo, ...files] = segments(url.pathname);
    if (!files.length) throw new HttpError('Expected /{repository}/{path}');
    const cfg = config(env);
    const hasRange = request.headers.has('Range');
    const filePath = files.join('/');
    const explicitRef = url.searchParams.get('ref');
    const canSpeculateCache = !hasRange && !cfg.privateRepos.has(repo) && explicitRef !== null && explicitRef.length > 0 && explicitRef.length <= 1024 && !/[\x00-\x1f\x7f]/.test(explicitRef);
    const buildCacheKey = r => {
        // Include upstream identity and effective ref; never put access tokens in keys.
        const keyUrl = new URL(`${url.origin}/${encodeURIComponent(repo)}/${encodePath(filePath)}`);
        keyUrl.searchParams.set('ref', r);
        keyUrl.searchParams.set('_upstream', `${cfg.base}/${cfg.owner}`);
        return new Request(keyUrl, { method: 'GET' });
    };
    let info;
    let speculatedCachePromise = null;
    if (canSpeculateCache) {
        speculatedCachePromise = caches.default.match(buildCacheKey(explicitRef));
        [info] = await Promise.all([repositoryInfo(cfg, repo, env, ctx), speculatedCachePromise]);
    } else {
        info = await repositoryInfo(cfg, repo, env, ctx);
    }
    if (info.requiresAuth) {
        if (speculatedCachePromise) {
            const unused = await speculatedCachePromise;
            await unused?.body?.cancel();
        }
        if (!env.TOKEN) throw new HttpError('Raw authentication is not configured.', 500);
        const supplied = url.searchParams.get('token') || request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
        const valid = await safeEqual(supplied, env.TOKEN) || (env.TOKEN_PREVIOUS ? await safeEqual(supplied, env.TOKEN_PREVIOUS) : false);
        if (!valid) return reply('Unauthorized.', 401);
    }
    const ref = explicitRef ?? info.defaultBranch;
    if (!ref || ref.length > 1024 || /[\x00-\x1f\x7f]/.test(ref)) throw new HttpError('Invalid ref.');
    const cacheKey = buildCacheKey(ref);
    const canReadCache = !info.requiresAuth && !hasRange;
    const cacheable = canReadCache && request.method === 'GET';
    if (canReadCache) {
        const cached = speculatedCachePromise ? await speculatedCachePromise : await caches.default.match(cacheKey);
        if (cached) {
            if (etagMatches(request.headers.get('If-None-Match'), cached.headers.get('ETag'))) {
                await cached.body?.cancel();
                return notModifiedResponse(cached.headers);
            }
            if (request.method === 'HEAD') {
                await cached.body?.cancel();
                return new Response(null, { status: cached.status, headers: cached.headers });
            }
            return cached;
        }
    }
    // The API's ref parameter handles branch names containing slashes unambiguously.
    const target = new URL(`${apiRoot(cfg, repo)}/raw/${encodePath(filePath)}`);
    target.searchParams.set('ref', ref);
    target.searchParams.set('_t', String(Math.floor(Date.now() / 60000)));
    const headers = giteaHeaders(env, info.requiresAuth);
    headers.Accept = '*/*';
    if (hasRange) {
        headers.Range = request.headers.get('Range');
    } else if (!cacheable) {
        const ifNoneMatch = request.headers.get('If-None-Match');
        const ifModifiedSince = request.headers.get('If-Modified-Since');
        if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
        if (ifModifiedSince) headers['If-Modified-Since'] = ifModifiedSince;
    }
    const upstreamResponse = await upstream(target.href, { method: 'GET', headers });
    if (!upstreamResponse.ok && upstreamResponse.status !== 416 && upstreamResponse.status !== 304) {
        await upstreamResponse.body?.cancel();
        return reply(upstreamResponse.status === 404 ? 'File not found on Gitea.' : 'Gitea raw request failed.', upstreamResponse.status === 404 ? 404 : 502);
    }
    const responseHeaders = new Headers(cors);
    for (const name of ['Content-Length', 'Content-Range', 'ETag', 'Last-Modified', 'Accept-Ranges']) {
        const value = upstreamResponse.headers.get(name);
        if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set('Cache-Control', info.requiresAuth ? 'private, no-store' : 'public, max-age=60');
    responseHeaders.set('X-Content-Type-Options', 'nosniff');
    if (upstreamResponse.status === 304) {
        await upstreamResponse.body?.cancel();
        return notModifiedResponse(responseHeaders);
    }
    const filename = files.at(-1);
    const dot = filename.lastIndexOf('.');
    const ext = dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
    responseHeaders.set('Content-Type', MIME[ext] ? `${MIME[ext]}; charset=utf-8` : upstreamResponse.headers.get('Content-Type') || 'application/octet-stream');
    if (request.method === 'HEAD') await upstreamResponse.body?.cancel();
    const response = new Response(request.method === 'HEAD' ? null : upstreamResponse.body, { status: upstreamResponse.status, headers: responseHeaders });
    if (cacheable && response.status === 200) ctx.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => console.error('Public cache write failed.')));
    return response;
}
