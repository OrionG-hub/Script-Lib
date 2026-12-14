/**
 * Shlink & Gitea Raw Proxy (Cloudflare Worker)
 * @author Orion
 */
import { HttpError, reply } from './common.js';
import { raw } from './raw.js';
import { webhook } from './bot.js';

export default {
    async fetch(request, env, ctx) {
        try {
            const url = new URL(request.url);
            return await (url.pathname === '/webhook' ? webhook(request, env, ctx) : raw(request, env, ctx, url));
        } catch (error) {
            if (error instanceof HttpError) return reply(error.message, error.status);
            // Do not log request URLs, upstream URLs, or error bodies containing tokens.
            console.error(JSON.stringify({ level: 'error', event: 'unhandled_error', errorName: error?.name || 'Error' }));
            return reply('Internal Server Error.', 500);
        }
    }
};
