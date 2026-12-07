const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const vm = require('node:vm');

// Use real SQLite for D1's atomic UPDATE/JSON semantics, and separate VM contexts
// for concurrent Worker instances. Only Telegram's external HTTP API is mocked.
const source = readFileSync(join(__dirname, '../worker.js'), 'utf8').replace('export default {', 'const worker = {');
const exportsSource = `;globalThis.bot = { worker, migrateDb, getUser, updUser, ensureInfoCardBeforeRelay,
    getCfg, setCfg, deleteCfg, handleUpdate,
    rebuildInfoCard, relayToTopic, sendStart, acquireCardLock, releaseCardLock };`;
const profile = { id: 42, first_name: 'Alice', username: 'alice' };
const ok = result => ({ status: 200, json: async () => ({ ok: true, result }) });
const failure = (description, status = 400) => ({ status, json: async () => ({ ok: false, error_code: status, description }) });

async function fixture(t, options = {}) {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const calls = [];
    const queries = [];
    let nextId = 100;
    const env = { BOT_TOKEN: 'test', ADMIN_GROUP_ID: '-100', ADMIN_IDS: '99', TELEGRAM_WEBHOOK_SECRET: 'test-secret', TG_BOT_DB: {
        prepare(query) {
            queries.push(query.trim().replace(/\s+/g, ' '));
            let args = [];
            return {
                bind(...values) { args = values; return this; },
                async run() { return { meta: { changes: Number(db.prepare(query).run(...args).changes) } }; },
                async first() { return db.prepare(query).get(...args) || null; },
                async all() {
                    const result = { results: db.prepare(query).all(...args) };
                    await options.onAll?.(query, result);
                    return result;
                }
            };
        },
        batch(statements) { return Promise.all(statements.map(s => s.run())); }
    }};
    const fetch = async (url, init) => {
        const call = { method: url.split('/').pop(), body: JSON.parse(init.body) };
        calls.push(call);
        const override = await options.respond?.(call);
        if (override) return override;
        if (call.method === 'getUserProfilePhotos') return ok({ photos: options.photo === false ? [] : [[{ file_id: 'avatar' }]] });
        if (call.method === 'createForumTopic') return ok({ message_thread_id: call.body.name === '待审批' ? 88 : 7 });
        if (call.method.startsWith('send') || call.method === 'copyMessage') return ok({ message_id: nextId++ });
        return ok(true);
    };
    function instance() {
        const context = vm.createContext({ fetch, setTimeout, clearTimeout, AbortController, TypeError, Request, Response, URL,
            URLSearchParams, TextEncoder, Uint8Array, btoa, crypto: globalThis.crypto,
            ...(options.random && { Math: Object.create(Math, { random: { value: options.random } }) }),
            Date: class extends Date { static now() { return options.now ? options.now() : Date.now(); } },
            console: { log() {}, warn() {}, error() {} } });
        vm.runInContext(source + exportsSource, context, { filename: join(__dirname, '../worker.js') });
        return context.bot;
    }
    const bot = instance();
    await bot.migrateDb(env);
    if (!options.defaultAdmission) db.prepare("INSERT INTO config (key, value) VALUES ('enable_contact_review', 'true')").run();
    const info = { name: 'Alice', username: 'alice', ...options.info };
    db.prepare("INSERT INTO users (user_id, topic_id, user_state, user_info_json, admission_state) VALUES ('42', ?, 'verified', ?, ?)")
        .run(options.topic === undefined ? '7' : options.topic, JSON.stringify(info), options.legacy ? 'none' : 'approved');
    const cardSends = () => calls.filter(c => ['sendPhoto', 'sendMessage'].includes(c.method)
        && (c.body.caption || c.body.text || '').includes('用户身份卡片'));
    return { bot, env, db, calls, queries, cardSends, instance };
}

function gate() {
    let open;
    const promise = new Promise(resolve => { open = resolve; });
    return { promise, open };
}

for (const textCard of [false, true]) {
    test(`refresh edits an existing ${textCard ? 'text' : 'photo'} card without sending/deleting`, async t => {
        const f = await fixture(t, { info: { card_msg_id: 80, join_date: 1000 }, respond: ({ method }) => {
            if (textCard && method === 'editMessageCaption') return failure('Bad Request: there is no caption in the message to edit');
        }});
        assert.equal(await f.bot.rebuildInfoCard(f.env, '42', '7'), 80);
        assert.equal(f.cardSends().length, 0);
        assert.equal(f.calls.filter(c => c.method === 'deleteMessage').length, 0);
        assert(f.calls.some(c => c.method === (textCard ? 'editMessageText' : 'editMessageCaption') && c.body.message_id === 80));
    });
}

test('unchanged card is a successful refresh', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 }, respond: ({ method }) => {
        if (method.startsWith('editMessage')) return failure('Bad Request: message is not modified');
    }});
    assert.equal(await f.bot.rebuildInfoCard(f.env, '42', '7'), 80);
    assert.equal(f.cardSends().length, 0);
});

test('editing permission failure reports failure and never creates a duplicate', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 }, respond: ({ method }) => {
        if (method.startsWith('editMessage')) return failure("Bad Request: message can't be edited");
    }});
    assert.equal(await f.bot.rebuildInfoCard(f.env, '42', '7'), null);
    assert.equal(f.cardSends().length, 0);
    assert.equal((await f.bot.getUser('42', f.env)).user_info.card_msg_id, 80);
});

test('concurrent first messages across Worker instances create one card before forwarding', async t => {
    const f = await fixture(t, { topic: null });
    const b = f.instance();
    const users = await Promise.all([f.bot.getUser('42', f.env), b.getUser('42', f.env)]);
    const msg = n => ({ chat: { id: 42 }, from: profile, date: 1000, text: 'hello', message_id: n });
    await Promise.all([f.bot.relayToTopic(msg(1), users[0], f.env), b.relayToTopic(msg(2), users[1], f.env)]);
    assert.equal(f.cardSends().length, 1);
    assert.equal(f.calls.filter(c => c.method === 'createForumTopic').length, 1);
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 2);
    const cardIndex = f.calls.findIndex(c => c === f.cardSends()[0]);
    assert(f.calls.every((c, i) => c.method !== 'copyMessage' || i > cardIndex));
    const u = await f.bot.getUser('42', f.env);
    assert(u.user_info.card_msg_id);
    assert.equal(u.card_creating, false);
});

test('concurrent refresh and initial card creation share the same D1 lock', async t => {
    const f = await fixture(t);
    const b = f.instance();
    const u = await f.bot.getUser('42', f.env);
    const ids = await Promise.all([
        f.bot.ensureInfoCardBeforeRelay(f.env, u, profile, '7', 1000),
        b.rebuildInfoCard(f.env, '42', '7')
    ]);
    assert.equal(ids[0], ids[1]);
    assert.equal(f.cardSends().length, 1);
});

test('concurrent replacement of a deleted card creates one replacement', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 }, respond: ({ method, body }) => {
        if (method.startsWith('editMessage') && body.message_id === 80) return failure('Bad Request: message to edit not found');
    }});
    const b = f.instance();
    const ids = await Promise.all([f.bot.rebuildInfoCard(f.env, '42', '7'), b.rebuildInfoCard(f.env, '42', '7')]);
    assert.equal(ids[0], ids[1]);
    assert.notEqual(ids[0], 80);
    assert.equal(f.cardSends().length, 1);
});

test('late profile writes cannot erase or restore a stale card ID', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80, join_date: 1000, dummy_msg_id: 79 } });
    const stale = await f.bot.getUser('42', f.env);
    await f.bot.updUser('42', { card_info: { card_msg_id: 90, dummy_msg_id: null } }, f.env);
    stale.user_info.note = 'new note';
    await f.bot.updUser('42', { user_info: stale.user_info }, f.env);
    let u = await f.bot.getUser('42', f.env);
    assert.equal(u.user_info.card_msg_id, 90);
    assert.equal(u.user_info.join_date, 1000);
    assert.equal(u.user_info.dummy_msg_id, null);
    assert.equal(u.user_info.note, 'new note');
    await f.bot.updUser('42', { user_info: { name: 'Bob' } }, f.env);
    u = await f.bot.getUser('42', f.env);
    assert.equal(u.user_info.card_msg_id, 90);
});

test('card ID is durable before pinning completes', async t => {
    const entered = gate(), finish = gate();
    const f = await fixture(t, { respond: async ({ method }) => {
        if (method === 'pinChatMessage') { entered.open(); await finish.promise; }
    }});
    const refresh = f.bot.rebuildInfoCard(f.env, '42', '7');
    await entered.promise;
    const u = await f.bot.getUser('42', f.env);
    assert(u.user_info.card_msg_id);
    assert.equal(u.card_creating, true);
    finish.open();
    await refresh;
    assert.equal((await f.bot.getUser('42', f.env)).card_creating, false);
});

test('failed send releases lock and does not blindly retry ambiguous delivery', async t => {
    const f = await fixture(t, { respond: ({ method }) => {
        if (method === 'sendPhoto') throw new TypeError('connection lost');
    }});
    assert.equal(await f.bot.rebuildInfoCard(f.env, '42', '7'), null);
    assert.equal(f.cardSends().length, 1);
    const u = await f.bot.getUser('42', f.env);
    assert.equal(u.card_creating, false);
    assert(!u.user_info.card_msg_id);
});

test('old lock holder cannot release a newer lease', async t => {
    const f = await fixture(t);
    f.db.prepare("UPDATE users SET card_creating=1, card_lock_at=1 WHERE user_id='42'").run();
    const lockAt = await f.bot.acquireCardLock(f.env, '42', '7');
    assert(lockAt > 1);
    await f.bot.releaseCardLock(f.env, '42', 1);
    assert.equal((await f.bot.getUser('42', f.env)).card_lock_at, lockAt);
    await f.bot.releaseCardLock(f.env, '42', lockAt);
    assert.equal((await f.bot.getUser('42', f.env)).card_creating, false);
});

test('refresh from a stale topic never moves or creates a card', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 } });
    assert.equal(await f.bot.rebuildInfoCard(f.env, '42', '999'), null);
    assert.equal(f.calls.length, 0);
    assert.equal((await f.bot.getUser('42', f.env)).topic_id, '7');
});

test('ordinary forwarding errors do not rebuild the user topic or card', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 }, respond: ({ method }) => {
        if (['copyMessage', 'forwardMessage'].includes(method)) return failure('Bad Request: message to copy not found');
    }});
    const u = await f.bot.getUser('42', f.env);
    await f.bot.relayToTopic({ chat: { id: 42 }, from: profile, date: 1000, text: 'hello', message_id: 5 }, u, f.env);
    assert.equal(f.cardSends().length, 0);
    assert.equal(f.calls.filter(c => c.method === 'createForumTopic').length, 0);
    assert.equal((await f.bot.getUser('42', f.env)).topic_id, '7');
});

test('integration: webhook → D1 → Telegram, duplicate update and refresh callback', async t => {
    const now = 120_000_000_000;
    const f = await fixture(t, { topic: null, now: () => now, random: () => 0 });
    const b = f.instance();
    async function webhook(bot, update) {
        const pending = [];
        const req = new Request('https://test.invalid/', {
            method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-secret' },
            body: JSON.stringify(update)
        });
        const response = await bot.worker.fetch(req, f.env, { waitUntil: p => pending.push(p) });
        assert.equal(response.status, 200);
        await Promise.all(pending);
    }
    const update = n => ({ update_id: n, message: {
        message_id: n, date: now / 1000, chat: { id: 42, type: 'private' }, from: profile, text: 'hello'
    }});
    await Promise.all([webhook(f.bot, update(1)), webhook(b, update(2))]);
    await webhook(b, update(1));
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 2);
    assert.equal(f.cardSends().length, 1);
    const u = await f.bot.getUser('42', f.env);
    await webhook(b, { update_id: 3, callback_query: {
        id: 'callback', from: { id: 99 }, data: 'refresh_card:42',
        message: { chat: { id: -100 }, message_id: u.user_info.card_msg_id, message_thread_id: 7 }
    }});
    assert.equal(f.cardSends().length, 1);
    assert(f.calls.some(c => c.method === 'editMessageCaption' && c.body.message_id === u.user_info.card_msg_id));
    assert(f.calls.some(c => c.body.text === '✅ 资料卡已刷新'));
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, 2);
});

const configReads = f => f.queries.filter(q => q === 'SELECT * FROM config').length;

test('missing config keys reuse one snapshot and preserve default/env/empty value precedence', async t => {
    const f = await fixture(t);
    f.env.BUSY_MESSAGE = 'environment reply';
    assert.equal(await f.bot.getCfg('enable_verify', f.env), 'true');
    assert.equal(await f.bot.getCfg('busy_msg', f.env), 'environment reply');
    assert.equal(await f.bot.getCfg('unknown_key', f.env), '');
    assert.equal(configReads(f), 1);
    await f.bot.setCfg('busy_msg', '', f.env);
    assert.equal(await f.bot.getCfg('busy_msg', f.env), '');
    await f.bot.deleteCfg('busy_msg', f.env);
    assert.equal(await f.bot.getCfg('busy_msg', f.env), 'environment reply');
    assert.equal(configReads(f), 3);
});

test('concurrent cold config reads share one database query', async t => {
    const f = await fixture(t);
    const values = await Promise.all(Array.from({ length: 20 }, () => f.bot.getCfg('enable_verify', f.env)));
    assert(values.every(v => v === 'true'));
    assert.equal(configReads(f), 1);
});

test('expired config snapshot reloads once and sees external changes', async t => {
    let now = Date.now();
    const f = await fixture(t, { now: () => now });
    assert.equal(await f.bot.getCfg('busy_mode', f.env), 'false');
    f.db.prepare('INSERT INTO config (key,value) VALUES (?,?)').run('busy_mode', 'true');
    assert.equal(await f.bot.getCfg('busy_mode', f.env), 'false');
    now += 60001;
    assert.equal(await f.bot.getCfg('busy_mode', f.env), 'true');
    assert.equal(configReads(f), 2);
});

for (const deleting of [false, true]) {
    test(`config ${deleting ? 'delete' : 'write'} invalidates an in-flight stale snapshot`, async t => {
        const entered = gate(), finish = gate();
        let blocked = false;
        const f = await fixture(t, { onAll: async query => {
            if (query === 'SELECT * FROM config' && !blocked) {
                blocked = true; entered.open(); await finish.promise;
            }
        }});
        f.db.prepare('INSERT INTO config (key,value) VALUES (?,?)').run('busy_msg', 'old');
        const pending = f.bot.getCfg('busy_msg', f.env);
        await entered.promise;
        if (deleting) await f.bot.deleteCfg('busy_msg', f.env);
        else await f.bot.setCfg('busy_msg', 'new', f.env);
        const laterReader = f.bot.getCfg('busy_msg', f.env);
        finish.open();
        assert.equal(await pending, deleting ? '当前是非营业时间，消息已收到，管理员稍后回复。' : 'new');
        assert.equal(await laterReader, await pending);
        assert.equal(configReads(f), 2);
    });
}

test('failed config read is not cached and can recover on next request', async t => {
    let fail = true;
    const f = await fixture(t, { onAll: async query => {
        if (query === 'SELECT * FROM config' && fail) { fail = false; throw new Error('database unavailable'); }
    }});
    f.db.prepare('INSERT INTO config (key,value) VALUES (?,?)').run('busy_mode', 'true');
    assert.equal(await f.bot.getCfg('busy_mode', f.env), 'false');
    assert.equal(await f.bot.getCfg('busy_mode', f.env), 'true');
    assert.equal(configReads(f), 2);
});

test('admin input state stays fresh across Worker instances including missing keys', async t => {
    const f = await fixture(t), b = f.instance();
    const key = 'admin_state:99';
    assert.equal(await f.bot.getCfg(key, f.env), '');
    await b.setCfg(key, '{"action":"input_note","target":"42"}', f.env);
    assert.equal(await f.bot.getCfg(key, f.env), '{"action":"input_note","target":"42"}');
    await b.deleteCfg(key, f.env);
    assert.equal(await f.bot.getCfg(key, f.env), '');
    assert.equal(configReads(f), 0);
});

test('reverse message lookup uses the index without changing returned mapping', async t => {
    const f = await fixture(t);
    f.db.prepare('INSERT INTO messages (user_id,message_id,topic_message_id) VALUES (?,?,?)').run('42','10','500');
    const query = 'SELECT user_id,message_id FROM messages WHERE topic_message_id=?';
    assert.equal(f.db.prepare(query).get('500').message_id, '10');
    assert(f.db.prepare('EXPLAIN QUERY PLAN ' + query).all('500')
        .some(row => row.detail.includes('USING INDEX idx_messages_topic_message_id')));
    await f.bot.migrateDb(f.env); // The migration remains safe to run again.
    assert.equal(f.db.prepare(query).get('500').user_id, '42');
});

test('legacy text card remembers type after first edit and skips caption calls thereafter', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80 }, respond: ({ method }) => {
        if (method === 'editMessageCaption') return failure('Bad Request: there is no caption in the message to edit');
        if (method === 'editMessageText') return failure('Bad Request: message is not modified');
    }});
    await f.bot.rebuildInfoCard(f.env, '42', '7');
    assert.equal((await f.bot.getUser('42', f.env)).user_info.card_type, 'text');
    f.calls.length = 0;
    assert.equal(await f.instance().rebuildInfoCard(f.env, '42', '7'), 80);
    assert.deepEqual(f.calls.map(c => c.method), ['editMessageText']);
    assert.equal(f.cardSends().length, 0);
});

test('new text cards store type immediately and stale profile writes cannot erase it', async t => {
    const f = await fixture(t, { photo: false });
    const stale = await f.bot.getUser('42', f.env);
    await f.bot.rebuildInfoCard(f.env, '42', '7');
    await f.bot.updUser('42', { user_info: { ...stale.user_info, note: 'test' } }, f.env);
    assert.equal((await f.bot.getUser('42', f.env)).user_info.card_type, 'text');
    f.calls.length = 0;
    await f.bot.rebuildInfoCard(f.env, '42', '7');
    assert.deepEqual(f.calls.map(c => c.method), ['editMessageText']);
});

test('known missing text card can be replaced with a photo card', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80, card_type: 'text' }, respond: ({ method, body }) => {
        if (method === 'editMessageText' && body.message_id === 80) return failure('Bad Request: message to edit not found');
    }});
    const id = await f.bot.rebuildInfoCard(f.env, '42', '7');
    assert.notEqual(id, 80);
    const info = (await f.bot.getUser('42', f.env)).user_info;
    assert.equal(info.card_type, 'photo');
    assert.equal(info.card_msg_id, id);
    assert.equal(f.cardSends().length, 1);
});

test('integration: warm verified messages retain timestamp edits without charging verification limits', async t => {
    const f = await fixture(t, { info: { card_msg_id: 80, card_type: 'text', join_date: 1000 } });
    const update = n => ({ update_id: n, message: {
        message_id: n, date: 1000 + n, chat: { id: 42, type: 'private' }, from: profile, text: 'hello'
    }});
    await f.bot.handleUpdate(update(1), f.env, {});
    const previousText = f.calls.find(c => c.method === 'editMessageText').body.text;
    f.queries.length = 0; f.calls.length = 0;
    await f.bot.handleUpdate(update(2), f.env, {});
    assert.equal(f.queries.length, 7);
    assert.equal(configReads(f), 0);
    assert.deepEqual(f.calls.map(c => c.method), ['editMessageText', 'copyMessage']);
    assert.notEqual(f.calls[0].body.text, previousText);
    assert.equal(f.calls[0].body.message_id, 80);
    assert.equal(f.cardSends().length, 0);
});

function privateUpdate(updateId, message, type = 'message') {
    return { update_id: updateId, [type]: {
        message_id: updateId, date: 1000, chat: { id: 42, type: 'private' }, from: profile, ...message
    } };
}

test('integration: link, media and forward policies apply independently', async t => {
    const f = await fixture(t);
    await f.bot.setCfg('enable_link_forwarding', 'false', f.env);
    await f.bot.handleUpdate(privateUpdate(1, {
        photo: [{ file_id: 'photo' }], caption: 'https://example.invalid',
        caption_entities: [{ type: 'url', offset: 0, length: 23 }]
    }), f.env, {});
    await f.bot.setCfg('enable_forward_forwarding', 'false', f.env);
    await f.bot.handleUpdate(privateUpdate(2, {
        text: 'forwarded channel post', forward_origin: { type: 'channel' }
    }), f.env, {});
    await f.bot.setCfg('enable_forward_forwarding', 'true', f.env);
    await f.bot.setCfg('enable_group_forwarding', 'false', f.env);
    await f.bot.handleUpdate(privateUpdate(3, {
        text: 'forwarded group post', forward_origin: { type: 'chat', sender_chat: { type: 'supergroup' } }
    }), f.env, {});
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 0);
});

test('integration: edits reach the forum only for relayed messages that still pass moderation', async t => {
    let now = 100_000;
    const f = await fixture(t, { now: () => now, info: { card_msg_id: 80, card_type: 'text', join_date: 1000 } });
    await f.bot.setCfg('block_keywords', '["promotion"]', f.env);
    await f.bot.handleUpdate(privateUpdate(1, { text: 'hello' }), f.env, {});
    f.calls.length = 0;
    const edit = (n, text, messageId = 1) => f.bot.handleUpdate(
        privateUpdate(n, { message_id: messageId, text }, 'edited_message'), f.env, {}
    );
    await edit(2, 'promotion');
    await edit(3, 'unmapped', 200);
    await f.bot.updUser('42', { is_muted: true }, f.env);
    await edit(4, 'muted');
    await f.bot.updUser('42', { is_muted: false, is_blocked: true }, f.env);
    await edit(5, 'blocked');
    await f.bot.updUser('42', { is_blocked: false, user_state: 'new' }, f.env);
    await edit(6, 'unverified');
    await f.bot.updUser('42', { user_state: 'verified' }, f.env);
    now += 2000;
    await edit(7, 'allowed edit');
    const notices = f.calls.filter(c => c.method === 'sendMessage' && c.body.chat_id === '-100');
    assert.equal(notices.length, 1);
    assert.match(notices[0].body.text, /hello.*allowed edit/s);
    assert.equal(f.db.prepare('SELECT text FROM messages WHERE message_id = ?').get('1').text, 'allowed edit');
});

test('concurrent keyword violations both count toward the automatic ban', async t => {
    const f = await fixture(t);
    await f.bot.setCfg('block_keywords', '["promotion"]', f.env);
    await f.bot.setCfg('block_threshold', '2', f.env);
    await Promise.all([
        f.bot.handleUpdate(privateUpdate(1, { text: 'promotion' }), f.env, {}),
        f.instance().handleUpdate(privateUpdate(2, { text: 'promotion' }), f.env, {})
    ]);
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.block_count, 2);
    assert.equal(user.is_blocked, true);
});

test('primary admin can reset verification while preserving the topic and ban', async t => {
    const f = await fixture(t, { info: { verify_nonce: 'old', verify_nonce_ts: 1 } });
    await f.bot.updUser('42', { is_blocked: true }, f.env);
    await f.bot.handleUpdate(privateUpdate(1, { text: '/reset 42' }), f.env, {});
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'verified');
    await f.bot.handleUpdate(privateUpdate(2, {
        text: '/reset 42', chat: { id: 99, type: 'private' }, from: { id: 99 }
    }), f.env, {});
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.user_state, 'new');
    assert.equal(user.user_info.verify_nonce, undefined);
    assert.equal(user.topic_id, '7');
    assert.equal(user.is_blocked, true);
});

test('verified users can send a burst without triggering verification limits', async t => {
    const f = await fixture(t, { now: () => 100_000, info: { card_msg_id: 80, card_type: 'text', join_date: 1000 } });
    const second = f.instance();
    for (let i = 1; i <= 8; i++) {
        await (i % 2 ? f.bot : second).handleUpdate(privateUpdate(i, { text: 'normal message' }), f.env, {});
    }
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 8);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM rate_limits').get().total, 0);
});

function signedInitData(userId, now) {
    const { createHmac } = require('node:crypto');
    const data = new URLSearchParams({ auth_date: String(now / 1000), user: JSON.stringify({ id: userId }) });
    const secret = createHmac('sha256', 'WebAppData').update('test').digest();
    data.set('hash', createHmac('sha256', secret).update([...data].map(([key, value]) => `${key}=${value}`).join('\n')).digest('hex'));
    return data.toString();
}

test('integration: verification rate limits count an IP once per request and separately limit signed accounts', async t => {
    const now = 120_000;
    const f = await fixture(t, { now: () => now });
    const submit = (bot, ip, initData = '') => bot.worker.fetch(new Request('https://test.invalid/submit_token', {
        method: 'POST', headers: { 'CF-Connecting-IP': ip },
        body: JSON.stringify({ initData })
    }), f.env, {});
    const signed = userId => signedInitData(userId, now);
    const second = f.instance();
    for (let id = 1; id <= 30; id++) {
        assert.equal((await submit(f.bot, '192.0.2.1', signed(id))).status, 400);
    }
    assert.equal((await submit(second, '192.0.2.1')).status, 429);
    for (let attempt = 1; attempt <= 10; attempt++) {
        assert.equal((await submit(second, '192.0.2.2', signed(42))).status, 400);
    }
    assert.equal((await submit(f.bot, '192.0.2.3', signed(42))).status, 429);
    assert.equal((await submit(f.bot, '192.0.2.3', signed(43))).status, 400);
});

test('integration: a reset during token validation invalidates the old challenge', async t => {
    const validating = gate();
    const resume = gate();
    const now = 120_000;
    const f = await fixture(t, {
        now: () => now,
        info: { verify_nonce: 'challenge', verify_nonce_ts: now },
        async respond(call) {
            if (call.method !== 'siteverify') return;
            validating.open();
            await resume.promise;
            return { json: async () => ({ success: true }) };
        }
    });
    await f.bot.updUser('42', { user_state: 'pending_turnstile' }, f.env);
    const submit = f.bot.worker.fetch(new Request('https://test.invalid/submit_token', {
        method: 'POST',
        body: JSON.stringify({ initData: signedInitData(42, now), nonce: 'challenge', token: 'test-token' })
    }), f.env, {});
    await Promise.race([validating.promise, submit.then(() => assert.fail('validation was not reached'))]);
    try {
        await f.instance().handleUpdate(privateUpdate(1, {
            text: '/reset 42', chat: { id: 99, type: 'private' }, from: { id: 99 }
        }), f.env, {});
    } finally {
        resume.open();
    }
    assert.equal((await submit).status, 400);
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'new');
});

test('integration: a valid web challenge advances to the configured question exactly once', async t => {
    const now = 120_000;
    const f = await fixture(t, {
        legacy: true,
        now: () => now,
        info: { verify_nonce: 'challenge', verify_nonce_ts: now },
        respond: call => call.method === 'siteverify' ? { json: async () => ({ success: true }) } : undefined
    });
    await f.bot.updUser('42', { user_state: 'pending_turnstile' }, f.env);
    const submit = () => f.bot.worker.fetch(new Request('https://test.invalid/submit_token', {
        method: 'POST',
        body: JSON.stringify({ initData: signedInitData(42, now), nonce: 'challenge', token: 'test-token' })
    }), f.env, {});
    const responses = await Promise.all([submit(), submit()]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'pending_verification');
    assert.equal(f.calls.filter(call => call.method === 'sendMessage' && call.body.chat_id === '42').length, 1);
    await f.bot.handleUpdate(privateUpdate(1, { text: '3' }), f.env, {});
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.user_state, 'verified');
    assert.equal(user.admission_state, 'pending');
});

function adminUpdate(n, text, admin = 99) {
    return privateUpdate(n, { text, chat: { id: admin, type: 'private' }, from: { id: admin } });
}

test('integration: a verified stranger waits for a primary admin before a personal topic is created', async t => {
    const f = await fixture(t, { topic: null, legacy: true });
    await f.bot.handleUpdate(privateUpdate(1, { text: 'first message' }), f.env, {});
    assert(!f.calls.some(c => c.method === 'copyMessage' || (c.method === 'createForumTopic' && c.body.name !== '待审批')));
    await f.instance().handleUpdate(adminUpdate(2, '/review'), f.env, {});
    assert(f.calls.some(c => c.method === 'sendMessage' && c.body.chat_id === '99' && /42.*Alice/s.test(c.body.text)));
    await f.bot.setCfg('authorized_admins', '["98"]', f.env);
    await f.bot.handleUpdate(adminUpdate(3, '/review approve 42', 98), f.env, {});
    await f.bot.handleUpdate(privateUpdate(4, { text: 'still waiting' }), f.env, {});
    assert(!f.calls.some(c => c.method === 'copyMessage'));
    await f.instance().handleUpdate(adminUpdate(5, '/review approve 42'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(6, { text: 'now allowed' }), f.env, {});
    assert.deepEqual(f.calls.filter(c => c.method === 'copyMessage').map(c => c.body.message_id), [6]);
    assert.deepEqual(f.calls.filter(c => String(c.body.message_thread_id) === '7' &&
        ['first message', 'still waiting'].includes(c.body.text)).map(c => c.body.text), ['first message', 'still waiting']);
});

test('integration: whitelist skips both gates while bans and revocation still apply', async t => {
    const f = await fixture(t, { legacy: true });
    await f.bot.updUser('42', { user_state: 'new' }, f.env);
    await f.bot.handleUpdate(adminUpdate(1, '/whitelist add 42'), f.env, {});
    await f.instance().handleUpdate(privateUpdate(2, { text: 'allowlisted' }), f.env, {});
    await f.bot.updUser('42', { is_blocked: true }, f.env);
    await f.bot.handleUpdate(privateUpdate(3, { text: 'banned' }), f.env, {});
    await f.bot.updUser('42', { is_blocked: false }, f.env);
    await f.bot.handleUpdate(adminUpdate(4, '/whitelist remove 42'), f.env, {});
    await f.instance().handleUpdate(privateUpdate(5, { text: 'removed' }), f.env, {});
    assert.deepEqual(f.calls.filter(c => c.method === 'copyMessage').map(c => c.body.message_id), [2]);
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'new');
});

test('integration: question success queues the user and rejection requires a reset to reapply', async t => {
    const f = await fixture(t, { legacy: true, now: () => 100_000 });
    await f.bot.setCfg('enable_verify', 'false', f.env);
    await f.bot.handleUpdate(adminUpdate(1, '/reset 42'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(2, { text: '/start' }), f.env, {});
    await f.bot.handleUpdate(privateUpdate(3, { text: '3' }), f.env, {});
    await f.bot.handleUpdate(adminUpdate(4, '/review reject 42'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(5, { text: '/start' }), f.env, {});
    await f.bot.handleUpdate(adminUpdate(6, '/review approve 42'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(7, { text: 'still rejected' }), f.env, {});
    assert(!f.calls.some(c => c.method === 'copyMessage'));
    assert(!f.calls.some(c => c.body.chat_id === '-100' && /old edit|消息修改|still rejected/.test(c.body.text)));
    await f.bot.handleUpdate(adminUpdate(8, '/reset 42'), f.env, {});
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'new');
});

test('a legacy topic and message mapping do not grant access while approval is pending', async t => {
    const f = await fixture(t, { legacy: true });
    f.db.prepare("INSERT INTO messages (user_id, message_id, topic_message_id) VALUES ('42', '1', '500')").run();
    await f.bot.handleUpdate(privateUpdate(10, { text: '/start' }), f.env, {});
    await f.bot.handleUpdate(privateUpdate(11, { message_id: 1, text: 'old edit' }, 'edited_message'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(12, { text: '/del', reply_to_message: { message_id: 1 } }), f.env, {});
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'pending');
    assert(!f.calls.some(c => c.body.chat_id === '-100' && /old edit|消息修改|still rejected/.test(c.body.text)));
});

test('an enabled but unconfigured web check does not fall back to question-only approval', async t => {
    const f = await fixture(t, { legacy: true, now: () => 100_000 });
    await f.bot.handleUpdate(adminUpdate(1, '/reset 42'), f.env, {});
    await f.bot.handleUpdate(privateUpdate(2, { text: '/start' }), f.env, {});
    await f.bot.handleUpdate(privateUpdate(3, { text: '3' }), f.env, {});
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.user_state, 'new');
    assert.equal(user.admission_state, 'none');
    assert(f.calls.some(c => c.method === 'sendMessage' && /网页验证暂时不可用/.test(c.body.text)));
});

test('integration: webhook without a configured secret cannot mutate the whitelist', async t => {
    const f = await fixture(t, { legacy: true });
    delete f.env.TELEGRAM_WEBHOOK_SECRET;
    const pending = [];
    const response = await f.bot.worker.fetch(new Request('https://test.invalid/', {
        method: 'POST', body: JSON.stringify(adminUpdate(1, '/whitelist add 42'))
    }), f.env, { waitUntil: p => pending.push(p) });
    await Promise.all(pending);
    assert.equal(response.status, 403);
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'none');
});

test('integration: an old /start cannot invalidate completed verification', async t => {
    const sendingWelcome = gate();
    const resume = gate();
    let welcomeCount = 0;
    const f = await fixture(t, { legacy: true, respond: async call => {
        if (call.body.text?.startsWith('欢迎') && ++welcomeCount === 1) {
            sendingWelcome.open();
            await resume.promise;
        }
    } });
    await f.bot.setCfg('enable_verify', 'false', f.env);
    await f.bot.handleUpdate(adminUpdate(1, '/reset 42'), f.env, {});
    const first = f.bot.handleUpdate(privateUpdate(2, { text: '/start' }), f.env, {});
    await Promise.race([sendingWelcome.promise, first.then(() => assert.fail('welcome was not sent'))]);
    try {
        await f.instance().handleUpdate(privateUpdate(3, { text: '/start' }), f.env, {});
        await f.bot.handleUpdate(privateUpdate(4, { text: '3' }), f.env, {});
    } finally {
        resume.open();
    }
    await first;
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.admission_state, 'pending');
    assert.equal(user.user_state, 'verified');
});

function admissionPanel(f) {
    let updateId = 500;
    const messageId = 50;
    const render = () => f.calls.findLast(call => call.body.reply_markup?.inline_keyboard &&
        String(call.body.chat_id) === '99');
    const panel = {
        async send(text) {
            await f.bot.handleUpdate(adminUpdate(++updateId, text), f.env, {});
        },
        async tap(label, { sender = 99, chat = 99, type = 'private', data, message = messageId } = {}) {
            const button = render()?.body.reply_markup.inline_keyboard.flat().find(item => typeof label === 'string'
                ? item.text === label : label?.test(item.text));
            assert(data || button, `missing panel button: ${label}`);
            await f.instance().handleUpdate({ update_id: ++updateId, callback_query: {
                id: String(updateId), from: { id: sender }, data: data || button.callback_data,
                message: { message_id: message, chat: { id: chat, type } }
            } }, f.env, {});
        },
        render
    };
    return panel;
}

test('integration: whitelist panel adds, paginates and removes by user ID', async t => {
    const f = await fixture(t, { legacy: true });
    const insert = f.db.prepare("INSERT INTO users (user_id, admission_state) VALUES (?, 'allowlisted')");
    for (let id = 101; id <= 109; id++) insert.run(String(id));
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('白名单');
    await panel.tap('下一页 ➡️');
    await panel.tap(/109/);
    await panel.tap('移出白名单');
    assert.equal((await f.bot.getUser('109', f.env)).admission_state, 'none');
    assert.match(panel.render().body.text, /第 1 页/);
    await panel.tap('添加用户');
    await panel.send('bad id');
    await panel.send('555');
    assert.equal((await f.bot.getUser('555', f.env)).admission_state, 'allowlisted');
    await panel.tap('添加用户');
    await panel.tap('取消');
    await panel.send('556');
    assert.equal((await f.bot.getUser('556', f.env)).admission_state, 'none');
});

test('integration: approval panel paginates, checks private admin rights and manages decisions', async t => {
    const f = await fixture(t, { legacy: true });
    const insert = f.db.prepare("INSERT INTO users (user_id, user_state, admission_state, admission_profile, admission_requested_at) VALUES (?, 'verified', 'pending', ?, ?)");
    for (let id = 101; id <= 110; id++) insert.run(String(id), `Applicant ${id}`, id);
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('审批管理');
    await panel.tap('下一页 ➡️');
    await panel.tap(/109/);
    const approve = panel.render().body.reply_markup.inline_keyboard.flat().find(button => button.text === '批准');
    assert(approve);
    await panel.tap(null, { sender: 98, chat: 98, data: approve.callback_data });
    await panel.tap(null, { chat: -100, type: 'supergroup', data: approve.callback_data });
    assert.equal((await f.bot.getUser('109', f.env)).admission_state, 'pending');
    f.db.prepare("UPDATE users SET admission_requested_at=900 WHERE user_id='109'").run();
    await panel.tap(null, { data: approve.callback_data });
    assert.equal((await f.bot.getUser('109', f.env)).admission_state, 'pending');
    await panel.tap(/109/);
    await panel.tap('批准');
    assert.equal((await f.bot.getUser('109', f.env)).admission_state, 'approved');
    await panel.tap(/110/);
    await panel.tap('拒绝');
    assert.equal((await f.bot.getUser('110', f.env)).admission_state, 'rejected');
    await panel.tap('已批准');
    await panel.tap(/109/);
    await panel.tap('撤销批准');
    assert.equal((await f.bot.getUser('109', f.env)).admission_state, 'rejected');
});

test('integration: a replacement whitelist prompt can cancel its draft', async t => {
    const f = await fixture(t, { legacy: true, respond: call => {
        if (!call.body.text?.startsWith('请输入要加入')) return;
        if (call.method === 'editMessageText') return failure('Bad Request: message to edit not found');
        if (call.method === 'sendMessage') return ok({ message_id: 70 });
    } });
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('白名单');
    await panel.tap('添加用户');
    await panel.tap('取消', { message: 70 });
    await panel.send('555');
    assert.equal((await f.bot.getUser('555', f.env)).admission_state, 'none');
});

test('integration: an expired callback acknowledgement does not suppress approval notification', async t => {
    let expired = false;
    const f = await fixture(t, { legacy: true, respond: call => {
        if (expired && call.method === 'answerCallbackQuery') return failure('QUERY_ID_INVALID');
    } });
    await f.bot.handleUpdate(privateUpdate(1, { text: 'Please approve' }), f.env, {});
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('审批管理');
    await panel.tap(/42/);
    expired = true;
    await panel.tap('批准');
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'approved');
    assert(f.calls.some(c => String(c.body.chat_id) === '42' && /审批已通过/.test(c.body.text)));
    assert.match(panel.render().body.text, /暂无用户/);
});

test('integration: contact review defaults off and the panel applies changes across Worker instances', async t => {
    const f = await fixture(t, { legacy: true, defaultAdmission: true, now: () => 100_000 });
    const panel = admissionPanel(f);
    await f.bot.handleUpdate(privateUpdate(1, { text: 'verified user can relay by default' }), f.env, {});
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 1);
    await panel.send('/start');
    await panel.tap('审批管理');
    await panel.tap('开启白名单与审批');
    await f.bot.handleUpdate(privateUpdate(2, { text: 'now requires approval' }), f.env, {});
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'pending');
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 1);
    await panel.tap('关闭白名单与审批');
    await f.bot.handleUpdate(privateUpdate(3, { text: 'verification is enough again' }), f.env, {});
    assert.equal(f.calls.filter(c => c.method === 'copyMessage').length, 2);
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'pending');
});

test('contact review off still requires verification from allowlisted IDs', async t => {
    const f = await fixture(t, { defaultAdmission: true, now: () => 100_000 });
    await f.bot.updUser('42', { user_state: 'new', admission_state: 'allowlisted' }, f.env);
    await f.bot.handleUpdate(privateUpdate(1, { text: 'still needs verification' }), f.env, {});
    assert(!f.calls.some(c => c.method === 'copyMessage'));
    await f.bot.updUser('42', { user_state: 'verified' }, f.env);
    for (let id = 2; id <= 8; id++) {
        await f.instance().handleUpdate(privateUpdate(id, { text: 'verify the limit' }), f.env, {});
    }
    assert.deepEqual(f.calls.filter(c => c.method === 'copyMessage').map(c => c.body.message_id), [2, 3, 4, 5, 6, 7, 8]);
});

test('integration: the verification limit panel configures limits and records their expiry', async t => {
    let now = 120_000;
    const f = await fixture(t, { defaultAdmission: true, now: () => now });
    await f.bot.setCfg('enable_verify', 'false', f.env);
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('限流管理');
    assert.match(panel.render().body.text, /<code>\/reset<\/code>/);
    await panel.tap('设置发起验证上限');
    await panel.send('0');
    await panel.send('2');
    assert.match(panel.render().body.text, /发起验证：2 次/);
    await panel.send('/reset 42');
    for (let id = 1; id <= 3; id++) {
        await f.bot.handleUpdate(privateUpdate(id, { text: '/start' }), f.env, {});
    }
    await panel.tap('刷新');
    assert.match(panel.render().body.text, /发起验证.*42/);
    await panel.tap('关闭限流');
    assert.match(panel.render().body.text, /发起验证.*已暂停/);
    await panel.tap('开启限流');
    now += 60_000;
    await panel.tap('刷新');
    assert.match(panel.render().body.text, /发起验证.*42.*已解除/);
});

test('integration: admin panel input prompts format only commands as inline code', async t => {
    const f = await fixture(t);
    const panel = admissionPanel(f);
    await panel.send('/start');
    await panel.tap('🤖 自动回复');
    await panel.tap('➕ 添加');
    const prompt = f.calls.findLast(c => c.method === 'editMessageText');
    assert.equal(prompt.body.parse_mode, 'HTML');
    assert.deepEqual(prompt.body.text.match(/<code>.*?<\/code>/g), ['<code>/cancel</code>']);
});

test('integration: reset does not clear a web limit, but disabling rate limits stops enforcement', async t => {
    const f = await fixture(t, { defaultAdmission: true, now: () => 120_000 });
    const token = signedInitData(42, 120_000);
    const submit = () => f.instance().worker.fetch(new Request('https://test.invalid/submit_token', {
        method: 'POST', headers: { 'CF-Connecting-IP': '192.0.2.1' },
        body: JSON.stringify({ initData: token })
    }), f.env, {});
    for (let i = 0; i < 10; i++) assert.equal((await submit()).status, 400);
    assert.equal((await submit()).status, 429);
    const panel = admissionPanel(f);
    await panel.send('/reset 42');
    assert.equal((await submit()).status, 429);
    await panel.send('/start');
    await panel.tap('限流管理');
    assert.match(panel.render().body.text, /网页验证账号.*42/);
    await panel.tap('关闭限流');
    assert.equal((await submit()).status, 400);
});

test('integration: automatic questions rotate, ignore old replies and unlock after two minutes', async t => {
    let now = 120_000;
    const f = await fixture(t, { defaultAdmission: true, now: () => now });
    await f.bot.setCfg('enable_verify', 'false', f.env);
    await f.bot.setCfg('qa_mode', 'math', f.env);
    await f.bot.handleUpdate(adminUpdate(1, '/reset 42'), f.env, {});
    const update = (id, text, replyId) => f.instance().handleUpdate(privateUpdate(id, {
        text, ...(replyId ? { reply_to_message: { message_id: replyId } } : {})
    }), f.env, {});
    const questions = () => f.calls.filter(c => c.body.reply_markup?.force_reply);
    const latestId = () => questions().length;
    await update(2, '/start');
    assert.equal(latestId(), 1);
    const first = await f.bot.getUser('42', f.env);
    let question = JSON.parse(first.qa_question);
    await update(3, '-1000', question.messageId);
    assert.equal(latestId(), 2);
    await update(4, '-1000', question.messageId);
    assert.equal(latestId(), 2);
    assert.equal(f.db.prepare("SELECT count FROM rate_limits WHERE bucket_key LIKE 'verify:answer:42:%'").get().count, 1);
    question = JSON.parse((await f.bot.getUser('42', f.env)).qa_question);
    await update(5, '-1000', question.messageId);
    question = JSON.parse((await f.bot.getUser('42', f.env)).qa_question);
    await update(6, '-1000', question.messageId);
    assert.equal(latestId(), 3);
    await update(7, '/start');
    assert.equal(latestId(), 3);
    assert.equal((await f.bot.getUser('42', f.env)).is_blocked, false);
    now += 120_000;
    await update(8, '/start');
    assert.equal(latestId(), 4);
    assert.equal(new Set(questions().map(call => call.body.text)).size, 4);
    question = JSON.parse((await f.bot.getUser('42', f.env)).qa_question);
    await update(9, String(question.answer), question.messageId);
    assert.equal((await f.bot.getUser('42', f.env)).user_state, 'verified');
});

test('integration: a delayed web start cannot replace an already active question', async t => {
    const welcome = gate();
    const resume = gate();
    const now = 120_000;
    const f = await fixture(t, {
        defaultAdmission: true, now: () => now, info: { verify_nonce: 'current', verify_nonce_ts: now },
        async respond(call) {
            if (call.method === 'siteverify') return { json: async () => ({ success: true }) };
            if (call.body.text?.startsWith('欢迎')) {
                welcome.open();
                await resume.promise;
            }
        }
    });
    Object.assign(f.env, { WORKER_URL: 'https://test.invalid', TURNSTILE_SECRET_KEY: 'mock', TURNSTILE_SITE_KEY: 'mock' });
    await f.bot.updUser('42', { user_state: 'pending_turnstile' }, f.env);
    const start = f.bot.handleUpdate(privateUpdate(1, { text: '/start' }), f.env, {});
    await Promise.race([welcome.promise, start.then(() => assert.fail('welcome was not sent'))]);
    try {
        const response = await f.instance().worker.fetch(new Request('https://test.invalid/submit_token', {
            method: 'POST',
            body: JSON.stringify({ initData: signedInitData(42, now), nonce: 'current', token: 'mock' })
        }), f.env, {});
        assert.equal(response.status, 200);
    } finally {
        resume.open();
    }
    await start;
    const user = await f.bot.getUser('42', f.env);
    assert.equal(user.user_state, 'pending_verification');
    assert(JSON.parse(user.qa_question).messageId);
});

test('integration: forum approval card updates the queue count and approval replays buffered messages in order', async t => {
    const f = await fixture(t, { topic: null, legacy: true, respond: call => {
        if (call.method === 'createForumTopic' && call.body.name === '待审批') return ok({ message_thread_id: 88 });
    } });
    await f.bot.handleUpdate(privateUpdate(3, { text: 'later' }), f.env, {});
    await f.instance().handleUpdate(privateUpdate(1, { text: 'earlier' }), f.env, {});
    const card = f.calls.find(c => c.method === 'sendMessage' && c.body.message_thread_id === 88 && c.body.reply_markup);
    assert.match(card?.body.text || '', /Alice.*@alice.*42/s);
    const update = f.calls.findLast(c => c.method === 'editMessageText' && /待转发.*2/.test(c.body.text));
    assert(update);
    assert(!f.calls.some(c => c.body.chat_id === '-100' && ['earlier', 'later'].includes(c.body.text)));
    const approve = card.body.reply_markup.inline_keyboard.flat().find(b => b.text === '批准');
    const click = (n, admin, thread = 88) => f.bot.handleUpdate({ update_id: n, callback_query: {
        id: String(n), data: approve.callback_data, from: { id: admin },
        message: { chat: { id: -100, type: 'supergroup' }, message_id: update.body.message_id, message_thread_id: thread }
    } }, f.env, {});
    await click(4, 98);
    await click(5, 99, 89);
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'pending');
    await click(6, 99);
    await click(7, 99);
    assert.deepEqual(f.calls.filter(c => String(c.body.message_thread_id) === '7' && ['earlier', 'later'].includes(c.body.text))
        .map(c => c.body.text), ['earlier', 'later']);
});

test('integration: pending messages survive cleanup, and rejection removes the entire queue', async t => {
    let now = 100_000;
    const f = await fixture(t, { legacy: true, random: () => 0, now: () => now });
    await f.bot.handleUpdate(privateUpdate(1, { text: 'first' }), f.env, {});
    now += 100 * 24 * 60 * 60 * 1000;
    const jobs = [];
    const update = await f.bot.worker.fetch(new Request('https://test.invalid/', {
        method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-secret' },
        body: JSON.stringify(privateUpdate(2, { text: 'second' }))
    }), f.env, { waitUntil: promise => jobs.push(promise) });
    assert.equal(update.status, 200);
    await Promise.all(jobs);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM admission_queue').get().total, 2);
    const card = f.calls.find(c => c.body.message_thread_id === 88 && c.body.reply_markup);
    const reject = card.body.reply_markup.inline_keyboard[0].find(button => button.text === '拒绝');
    const cardId = (await f.bot.getUser('42', f.env)).review_card_id;
    await f.instance().handleUpdate({ update_id: 3, callback_query: {
        id: 'reject', data: reject.callback_data, from: { id: 99 },
        message: { chat: { id: -100, type: 'supergroup' }, message_id: cardId, message_thread_id: 88 }
    } }, f.env, {});
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM admission_queue').get().total, 0);
    assert(!f.calls.some(c => c.body.chat_id === '-100' && ['first', 'second'].includes(c.body.text)));
});

test('integration: scheduled replay resumes the backlog and rechecks the latest queued edit', async t => {
    const f = await fixture(t, { legacy: true });
    for (let i = 1; i <= 8; i++) {
        await f.bot.handleUpdate(privateUpdate(i, { text: `queued ${i}` }), f.env, {});
    }
    await f.bot.handleUpdate(privateUpdate(9, { message_id: 8, text: 'promotion' }, 'edited_message'), f.env, {});
    await f.bot.setCfg('block_keywords', '["promotion"]', f.env);
    await f.bot.handleUpdate(adminUpdate(10, '/review approve 42'), f.env, {});
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM admission_queue').get().total, 4);
    const jobs = [];
    await f.instance().worker.scheduled({}, f.env, { waitUntil: promise => jobs.push(promise) });
    await Promise.all(jobs);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM admission_queue').get().total, 0);
    const delivered = f.calls.filter(c => String(c.body.message_thread_id) === '7' && /^queued /.test(c.body.text))
        .map(c => c.body.text);
    assert.deepEqual(delivered, Array.from({ length: 7 }, (_, i) => `queued ${i + 1}`));
    assert(!f.calls.some(c => String(c.body.message_thread_id) === '7' && c.body.text === 'promotion'));
});

test('integration: only the reviewing admin can preview queued content without approving it', async t => {
    const f = await fixture(t, { topic: null, legacy: true });
    await f.bot.handleUpdate(privateUpdate(1, { text: '想咨询一下' }), f.env, {});
    assert(f.calls.some(c => String(c.body.chat_id) === '42' && /现在就可以发送消息.*审批通过后/.test(c.body.text)));
    await f.bot.handleUpdate(privateUpdate(2, { photo: [{ file_id: 'file-1' }], caption: '截图说明' }), f.env, {});
    await f.bot.handleUpdate(privateUpdate(3, { text: '/start' }), f.env, {});
    assert(f.calls.some(c => String(c.body.chat_id) === '42' && /等待审批.*现在就可以发送消息/s.test(c.body.text)));
    const card = f.calls.find(c => c.body.message_thread_id === 88 && c.body.reply_markup);
    const preview = card.body.reply_markup.inline_keyboard.flat().find(button => button.text === '预览消息');
    assert(preview);
    const cardId = (await f.bot.getUser('42', f.env)).review_card_id;
    const click = (id, sender) => f.instance().handleUpdate({ update_id: id, callback_query: {
        id: String(id), from: { id: sender }, data: preview.callback_data,
        message: { chat: { id: -100, type: 'supergroup' }, message_thread_id: 88, message_id: cardId }
    } }, f.env, {});
    await click(4, 98);
    assert(!f.calls.some(c => c.method === 'answerCallbackQuery' && /截图说明/.test(c.body.text)));
    await click(5, 99);
    const alert = f.calls.findLast(c => c.method === 'answerCallbackQuery');
    assert.equal(alert.body.show_alert, true);
    assert.match(alert.body.text, /想咨询一下.*图片.*截图说明/s);
    assert.equal((await f.bot.getUser('42', f.env)).admission_state, 'pending');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS total FROM admission_queue').get().total, 2);
    assert(!f.calls.some(c => ['copyMessage', 'sendPhoto'].includes(c.method) ||
        (c.method === 'createForumTopic' && c.body.name !== '待审批')));
});
