/**
 * Telegram Bot Worker v3.68 (No-Receipt Mod, No-Username Fix & Security Hardening)
 * 完整功能版：保留所有备份、配置面板、辅助函数
 * * 修改 1: 修复了无用户名用户无法推送卡片的问题
 * * 修改 2: 彻底移除了管理员回复的“✅ 已回复”提示
 * * 修改 3: 彻底移除了用户发送消息后的“✅ 已送达”回执
 * * 修改 4: 增加 Webhook secret、WebApp initData、nonce、管理员精确匹配与正则安全检查
 * @author Orion
 */

// --- 1. 静态配置与常量 ---
// 缓存系统，用于减少数据库读写压力，降低 Worker KV/D1 计费
const CACHE = { data: {}, ts: 0, ttl: 60000, configLoading: null, configVersion: 0, user_locks: {}, warn_cd: {}, admin: { ts: 0, ttl: 60000, primary: new Set(), auth: new Set() }, json: { version: -1, map: new Map() }, regex: new Map(), idSets: new Map(), hashes: new Map() };

const DEFAULTS = {
    // 基础设置
    welcome_msg: "欢迎 {name}！使用前请先完成验证。",

    // 验证设置
    enable_verify: "true",
    enable_qa_verify: "true",
    captcha_mode: "turnstile",
    verif_q: "1+1=?\n提示：答案在简介中。",
    verif_a: "3",
    qa_mode: "custom",
    qa_max_ops: "2",
    verify_ip_per_minute: "30",
    verify_user_per_minute: "10",
    verify_start_per_minute: "5",
    verify_answer_per_minute: "10",

    // 风控设置
    block_threshold: "5",

    // 转发类型开关配置
    enable_image_forwarding: "true", enable_link_forwarding: "true", enable_text_forwarding: "true",
    enable_channel_forwarding: "true", enable_forward_forwarding: "true", enable_audio_forwarding: "true", enable_sticker_forwarding: "true",
    enable_user_forwarding: "true", enable_group_forwarding: "true",

    // 话题与列表存储占位
    backup_group_id: "", blocked_topic_id: "",
    busy_mode: "false", busy_msg: "当前是非营业时间，消息已收到，管理员稍后回复。",
    block_keywords: "[]", keyword_responses: "[]", authorized_admins: "[]"
};

// 消息类型检查与映射字典
const MSG_TYPES = [
    { check: m => m.audio || m.voice, key: 'enable_audio_forwarding', name: "语音/音频" },
    { check: m => m.sticker || m.animation, key: 'enable_sticker_forwarding', name: "贴纸/GIF" },
    { check: m => m.photo || m.video || m.document, key: 'enable_image_forwarding', name: "媒体文件" }
];

const VERIFY_RATE_SETTINGS = {
    verify_ip_per_minute: "网页验证 IP",
    verify_user_per_minute: "网页验证账号",
    verify_start_per_minute: "发起验证",
    verify_answer_per_minute: "答题提交"
};
const VERIFY_WINDOW_MS = 60000;
const QA_TTL_MS = 120000;
const QA_LOCK_MS = 120000;
const QA_WRONG_LIMIT = 3;
const RATE_LIMIT_RETENTION_MS = 10 * 60 * 1000;
const REGEX_MAX_PATTERN_LEN = 256;
const REGEX_MAX_TEXT_LEN = 512;
const MAX_BATCH_DELETE = 100;
const API_TIMEOUT_MS = 15000;
const API_MAX_RETRIES = 2;
const TOPIC_LOCK_TIMEOUT_MS = 30000;
const CARD_LOCK_TIMEOUT_MS = 180000;
const DATABASE_RETENTION_SECONDS = 90 * 24 * 60 * 60;
const RULE_PAGE_SIZE = 20;
const REGEX_REJECT_PATTERNS = [
    /\([^)]*\)\s*[+*{]/,
    /\(\s*\.\*\s*\)\s*\+/,
    /\(\s*\.\+\s*\)\s*\+/,
    /\\[1-9]/,
    /\(\?<=[\s\S]*\)/,
    /\(\?<![\s\S]*\)/
];

let migrationPromise = null;

// --- 2. 核心入口 (Entry Point) ---
export default {
    async scheduled(_event, env, ctx) {
        ctx.waitUntil(processAdmissionJobs(env));
    },

    async fetch(req, env, ctx) {
        try {
            const url = new URL(req.url);
            if (req.method === "POST" && url.pathname !== "/submit_token" && !(await isTelegramWebhook(req, env))) {
                return new Response("Forbidden", { status: 403 });
            }
            // GET 根路径健康检查无需访问 D1
            if (req.method === "GET" && url.pathname === "/") {
                return new Response("Bot v3.68 Active", { status: 200 });
            }

            // GET 请求处理：验证页面加载
            if (req.method === "GET") {
                if (url.pathname === "/verify") {
                    await dbInit(env);
                    return handleVerifyPage(url, env);
                }
            }
            // POST 请求处理：Telegram Webhook 核心逻辑接收端
            if (req.method === "POST") {
                if (url.pathname === "/submit_token") {
                    await dbInit(env);
                    if (Math.random() < 0.01) ctx?.waitUntil?.(cleanupRateLimits(env));
                    return handleTokenSubmit(req, env);
                }
                try {
                    const update = await req.json();
                    ctx.waitUntil((async () => {
                        await dbInit(env);
                        await handleUpdate(update, env, ctx);
                    })().catch(err => console.error("Update Failed:", err?.stack || err)));
                    if (Math.random() < 0.01) ctx.waitUntil(dbInit(env).then(() => cleanupDatabase(env)));
                    return new Response("OK");
                } catch (jsonErr) {
                    console.error("Invalid JSON Update:", jsonErr);
                    return new Response("Bad Request", { status: 400 });
                }
            }
        } catch (e) {
            console.error("Critical Worker Error:", e);
            return new Response("Internal Server Error", { status: 500 });
        }
        return new Response("404 Not Found", { status: 404 });
    }
};

// --- 3. 数据库与工具函数 ---
// 安全解析JSON，避免非规范格式导致脚本执行中断
const safeParse = (str, fallback = {}) => {
    if (!str) return fallback;
    try { return JSON.parse(str); }
    catch (e) { console.error("JSON Parse Error:", e); return fallback; }
};

// SQL 执行封装，支持不同的运行类型 (run, all, first)
const sql = async (env, query, args = [], type = 'run') => {
    try {
        const stmt = env.TG_BOT_DB.prepare(query).bind(...(Array.isArray(args) ? args : [args]));
        return type === 'run' ? await stmt.run() : await stmt[type]();
    } catch (e) {
        console.error(`SQL Error [${query}]:`, e);
        return null;
    }
};

// 获取配置项：优先命中内存缓存以提升响应速度
async function getCfg(key, env) {
    // 管理员输入状态跨请求、跨实例变化，按主键实时读取，不缓存缺失状态。
    if (key.startsWith('admin_state:') || Object.hasOwn(VERIFY_RATE_SETTINGS, key) || key === 'qa_mode' || key === 'qa_max_ops') {
        const row = await sql(env, "SELECT value FROM config WHERE key=?", key, 'first');
        return row?.value ?? env[key.toUpperCase()] ?? DEFAULTS[key] ?? "";
    }
    while (!CACHE.ts || Date.now() - CACHE.ts >= CACHE.ttl) {
        const version = CACHE.configVersion;
        if (!CACHE.configLoading) {
            CACHE.configLoading = (async () => {
                const rows = await sql(env, "SELECT * FROM config", [], 'all');
                // 配置写入期间返回的旧快照不能重新填充缓存。
                if (version !== CACHE.configVersion) return false;
                if (rows?.results) {
                    CACHE.data = Object.fromEntries(rows.results.map(r => [r.key, r.value]));
                    CACHE.ts = Date.now();
                }
                return true;
            })().finally(() => { CACHE.configLoading = null; });
        }
        const current = await CACHE.configLoading;
        if (current && version === CACHE.configVersion) break;
    }
    // 快照内缺失的键同样命中缓存，直接回退环境变量或默认值。
    const envKey = key.toUpperCase().replace(/_MSG|_Q|_A/, m => ({'_MSG':'_MESSAGE','_Q':'_QUESTION','_A':'_ANSWER'}[m]));
    return CACHE.data[key] !== undefined ? CACHE.data[key] : (env[envKey] || DEFAULTS[key] || "");
}

// 设置配置项：同步使当前内存缓存失效
async function setCfg(key, val, env) {
    await sql(env, "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", [key, val]);
    CACHE.configVersion += 1;
    CACHE.ts = 0;
    if (key === 'authorized_admins') CACHE.admin.ts = 0;
}

// 删除配置项：同步失效缓存，避免旧值被 getCfg 误读
async function deleteCfg(key, env) {
    await sql(env, "DELETE FROM config WHERE key=?", key);
    delete CACHE.data[key];
    CACHE.configVersion += 1;
    CACHE.ts = 0;
    if (key === 'authorized_admins') CACHE.admin.ts = 0;
}

// 获取或初始化用户信息实体
async function getUser(id, env) {
    const query = `SELECT users.*, EXISTS (
        SELECT 1 FROM admission_queue WHERE admission_queue.user_id=users.user_id AND failed_at IS NULL
    ) AS review_has_queue FROM users WHERE user_id=?`;
    let u = await sql(env, query, id, 'first');
    if (!u) {
        try { await sql(env, "INSERT OR IGNORE INTO users (user_id, user_state) VALUES (?, 'new')", id); } catch {}
        u = await sql(env, query, id, 'first');
    }
    if (!u) u = { user_id: id, user_state: 'new', is_blocked: 0, is_muted: 0, block_count: 0, first_message_sent: 0, topic_id: null, topic_creating: 0, topic_lock_at: null, card_creating: 0, card_lock_at: null, user_info_json: "{}" };

    return hydrateUser(u);
}

function hydrateUser(u) {
    // 布尔状态类型转换及附属 JSON 解析
    u.is_blocked = !!u.is_blocked;
    u.is_muted = !!u.is_muted;
    u.first_message_sent = !!u.first_message_sent;
    u.topic_creating = !!u.topic_creating;
    u.card_creating = !!u.card_creating;
    u.user_info = safeParse(u.user_info_json);
    return u;
}

// 增量更新用户信息记录
async function updUser(id, data, env) {
    const { user_info, card_info, ...fields } = data;
    const keys = Object.keys(fields);
    const assignments = keys.map(k => `${k}=?`);
    const values = keys.map(k => typeof fields[k] === 'boolean' ? (fields[k] ? 1 : 0) : fields[k]);
    if (user_info || card_info) {
        let infoExpr = "COALESCE(user_info_json, '{}')";
        if (user_info) {
            // 普通资料写入可能来自旧请求，保留当前数据库中的卡片与验证状态。
            infoExpr = `json_set(?, '$.card_msg_id', json_extract(${infoExpr}, '$.card_msg_id'),
                '$.card_type', json_extract(${infoExpr}, '$.card_type'),
                '$.card_photo_id', json_extract(${infoExpr}, '$.card_photo_id'),
                '$.dummy_msg_id', json_extract(${infoExpr}, '$.dummy_msg_id'),
                '$.verify_nonce', json_extract(${infoExpr}, '$.verify_nonce'),
                '$.verify_nonce_ts', json_extract(${infoExpr}, '$.verify_nonce_ts'),
                '$.join_date', json_extract(${infoExpr}, '$.join_date'))`;
            values.push(JSON.stringify(user_info));
        }
        if (card_info) {
            infoExpr = `json_patch(${infoExpr}, ?)`;
            values.push(JSON.stringify(card_info));
        }
        assignments.push(`user_info_json=${infoExpr}`);
    }
    if (!assignments.length) return;
    const query = `UPDATE users SET ${assignments.join(',')} WHERE user_id=?`;
    values.push(id);
    // 卡片 ID 落库失败必须报错，不能静默当作保存成功。
    if (card_info) return env.TG_BOT_DB.prepare(query).bind(...values).run();
    await sql(env, query, values);
}

// 数据库表结构初始化与防御性兼容处理
async function dbInit(env) {
    if (!env.TG_BOT_DB) return;
    if (migrationPromise) return migrationPromise;
    migrationPromise = migrateDb(env).catch((error) => {
        migrationPromise = null;
        throw error;
    });
    return migrationPromise;
}

const SCHEMA_MIGRATION_KEY = 'migration:schema_v2';

async function migrateDb(env) {
    const db = env.TG_BOT_DB;
    try {
        const done = await db.prepare("SELECT value FROM config WHERE key=?").bind(SCHEMA_MIGRATION_KEY).first();
        if (done?.value === '1') return;
    } catch {}

    await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS users (user_id TEXT PRIMARY KEY, user_state TEXT DEFAULT 'new', is_blocked INTEGER DEFAULT 0, is_muted INTEGER DEFAULT 0, block_count INTEGER DEFAULT 0, first_message_sent INTEGER DEFAULT 0, topic_id TEXT, topic_creating INTEGER DEFAULT 0, topic_lock_at INTEGER, card_creating INTEGER DEFAULT 0, card_lock_at INTEGER, user_info_json TEXT, updated_at INTEGER)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS messages (user_id TEXT, message_id TEXT, text TEXT, date INTEGER, topic_message_id TEXT, PRIMARY KEY (user_id, message_id))`),
        db.prepare(`CREATE TABLE IF NOT EXISTS processed_updates (update_id TEXT PRIMARY KEY, processed_at INTEGER NOT NULL)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS qa_history (
            user_id TEXT NOT NULL, expression TEXT NOT NULL, PRIMARY KEY (user_id, expression)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS admission_queue (
            user_id TEXT NOT NULL, message_id INTEGER NOT NULL, payload TEXT NOT NULL, failed_at INTEGER,
            PRIMARY KEY (user_id, message_id)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (bucket_key TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, count INTEGER NOT NULL, limited INTEGER NOT NULL DEFAULT 0)`)
    ]);
    await ensureColumn(env, "users", "is_muted", "INTEGER DEFAULT 0");
    await ensureColumn(env, "users", "topic_creating", "INTEGER DEFAULT 0");
    await ensureColumn(env, "users", "topic_lock_at", "INTEGER");
    await ensureColumn(env, "users", "card_creating", "INTEGER DEFAULT 0");
    await ensureColumn(env, "users", "card_lock_at", "INTEGER");
    await ensureColumn(env, "users", "updated_at", "INTEGER");
    await ensureColumn(env, "users", "qa_question", "TEXT");
    await ensureColumn(env, "users", "qa_wrong_at", "TEXT");
    await ensureColumn(env, "users", "qa_locked_until", "INTEGER NOT NULL DEFAULT 0");
    await ensureColumn(env, "users", "admission_state", "TEXT NOT NULL DEFAULT 'none'");
    await ensureColumn(env, "users", "admission_profile", "TEXT");
    await ensureColumn(env, "users", "admission_requested_at", "INTEGER");
    await ensureColumn(env, "users", "review_card_id", "INTEGER");
    await ensureColumn(env, "users", "review_card_count", "INTEGER");
    await ensureColumn(env, "users", "review_queue_count", "INTEGER NOT NULL DEFAULT 0");
    await ensureColumn(env, "users", "review_card_version", "INTEGER NOT NULL DEFAULT 0");
    await ensureColumn(env, "users", "review_card_lease", "INTEGER");
    await ensureColumn(env, "users", "review_drain_lease", "INTEGER");
    await ensureColumn(env, "users", "review_drain_at", "INTEGER");
    await ensureColumn(env, "messages", "topic_message_id", "TEXT");
    await ensureColumn(env, "processed_updates", "processed_at", "INTEGER DEFAULT 0");
    await ensureColumn(env, "rate_limits", "limited", "INTEGER NOT NULL DEFAULT 0");
    await db.batch([
        db.prepare(`
            CREATE TRIGGER IF NOT EXISTS admission_reject_clear AFTER UPDATE OF admission_state ON users
            WHEN OLD.admission_state='pending' AND NEW.admission_state='rejected'
            BEGIN DELETE FROM admission_queue WHERE user_id=NEW.user_id; END
        `),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_users_qa_locked_until ON users(qa_locked_until)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_users_topic_id ON users(topic_id)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_topic_message_id ON messages(topic_message_id)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_processed_updates_time ON processed_updates(processed_at)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_users_admission ON users(admission_state, admission_requested_at, user_id)"),
        db.prepare("CREATE INDEX IF NOT EXISTS idx_admission_queue_active ON admission_queue(user_id) WHERE failed_at IS NULL")
    ]);
    await migrateReviewQueueCounts(env);
    await db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, '1')").bind(SCHEMA_MIGRATION_KEY).run();
}

async function migrateReviewQueueCounts(env) {
    const db = env.TG_BOT_DB;
    const migration = 'migration:review_queue_count_v1';
    if (await db.prepare("SELECT 1 FROM config WHERE key=?").bind(migration).first()) return;
    await db.batch([
        db.prepare(`
            CREATE TRIGGER IF NOT EXISTS admission_queue_count_insert AFTER INSERT ON admission_queue
            BEGIN UPDATE users SET review_queue_count=review_queue_count+1 WHERE user_id=NEW.user_id; END
        `),
        db.prepare(`
            CREATE TRIGGER IF NOT EXISTS admission_queue_count_delete AFTER DELETE ON admission_queue
            BEGIN UPDATE users SET review_queue_count=MAX(0, review_queue_count-1) WHERE user_id=OLD.user_id; END
        `),
        db.prepare(`
            UPDATE users SET review_queue_count=(
                SELECT COUNT(*) FROM admission_queue WHERE admission_queue.user_id=users.user_id
            ) WHERE NOT EXISTS (SELECT 1 FROM config WHERE key=?)
                AND EXISTS (SELECT 1 FROM admission_queue WHERE admission_queue.user_id=users.user_id)
        `).bind(migration),
        db.prepare("INSERT OR IGNORE INTO config (key, value) VALUES (?, '1')").bind(migration)
    ]);
}

async function ensureColumn(env, tableName, columnName, definition) {
    try {
        await env.TG_BOT_DB.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`).run();
    } catch (error) {
        const message = String(error?.message || error).toLowerCase();
        if (!message.includes("duplicate column") && !message.includes("already exists")) {
            console.warn(`Skip migration column ${tableName}.${columnName}:`, error?.message || error);
        }
    }
}

async function safeDbRun(env, query) {
    try {
        await env.TG_BOT_DB.prepare(query).run();
    } catch (error) {
        console.warn(`Skip migration query [${query}]:`, error?.message || error);
    }
}

async function claimUpdate(updateId, env) {
    if (updateId === undefined || updateId === null || !env.TG_BOT_DB) return true;
    const result = await env.TG_BOT_DB.prepare(`
        INSERT OR IGNORE INTO processed_updates (update_id, processed_at) VALUES (?, ?)
    `).bind(String(updateId), Math.floor(Date.now() / 1000)).run();
    return Number(result.meta?.changes || 0) === 1;
}

// 风控开关跨 Worker 实例读取，避免缓存延迟造成准入规则不一致。
async function getContactPolicy(env) {
    const { results } = await env.TG_BOT_DB.prepare(
        "SELECT key, value FROM config WHERE key IN ('enable_contact_review', 'enable_rate_limits')"
    ).all();
    const settings = Object.fromEntries(results.map(({ key, value }) => [key, value]));
    return {
        admission: settings.enable_contact_review === 'true',
        rateLimits: settings.enable_rate_limits !== 'false'
    };
}

function boundedSetting(value, fallback, max) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= max ? n : Number(fallback);
}

async function verificationRate(key, env) {
    return { window: VERIFY_WINDOW_MS, max: boundedSetting(await getCfg(key, env), DEFAULTS[key], 600) };
}

async function withinRateLimit(env, key, { window, max }) {
    const bucket = Math.floor(Date.now() / window);
    const row = await env.TG_BOT_DB.prepare(`
        INSERT INTO rate_limits (bucket_key, expires_at, count) VALUES (?, ?, 1)
        ON CONFLICT(bucket_key) DO UPDATE SET
            count = CASE WHEN count < ? THEN count + 1 ELSE count END,
            limited = CASE WHEN count >= ? THEN 1 ELSE 0 END
        WHERE rate_limits.limited = 0 OR count < ?
        RETURNING limited
    `).bind(`${key}:${bucket}`, (bucket + 1) * window, max, max, max).first();
    return row?.limited === 0;
}

async function cleanupRateLimits(env) {
    await sql(env, "DELETE FROM rate_limits WHERE expires_at <= ?", Date.now() - RATE_LIMIT_RETENTION_MS);
}

async function cleanupDatabase(env) {
    if (!env.TG_BOT_DB) return;
    const cutoff = Math.floor(Date.now() / 1000) - DATABASE_RETENTION_SECONDS;
    try {
        await env.TG_BOT_DB.batch([
            env.TG_BOT_DB.prepare("DELETE FROM messages WHERE date < ?").bind(cutoff),
            env.TG_BOT_DB.prepare("DELETE FROM processed_updates WHERE processed_at < ?").bind(cutoff),
            env.TG_BOT_DB.prepare("DELETE FROM rate_limits WHERE expires_at <= ?").bind(Date.now() - RATE_LIMIT_RETENTION_MS)
        ]);
    } catch (error) {
        console.error("DB cleanup failed:", error);
    }
}

// --- 4. 业务逻辑 (核心流) ---

// Telegram Bot API 原生请求封装
async function api(token, method, body, attempt = 0, retryAmbiguous = true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    try {
        const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal
        });
        let d;
        try {
            d = await r.json();
        } catch {
            throw new Error(`Telegram API 返回非 JSON (${method}, ${r.status})`);
        }
        if (!d.ok) {
            const retryAfter = Number(d.parameters?.retry_after || 0);
            if (d.error_code === 429 && retryAfter > 0 && attempt < API_MAX_RETRIES) {
                await sleep(Math.min(retryAfter * 1000, 10000));
                return api(token, method, body, attempt + 1, retryAmbiguous);
            }
            if (retryAmbiguous && r.status >= 500 && attempt < API_MAX_RETRIES) {
                await sleep(500 * (attempt + 1));
                return api(token, method, body, attempt + 1, retryAmbiguous);
            }
            console.warn(`TG API Error [${method}]:`, d.description);
            throw new Error(d.description || `Telegram API failed (${method})`);
        }
        return d.result;
    } catch (e) {
        if (retryAmbiguous && attempt < API_MAX_RETRIES && (e?.name === "AbortError" || e instanceof TypeError)) {
            await sleep(500 * (attempt + 1));
            return api(token, method, body, attempt + 1, retryAmbiguous);
        }
        throw e?.name === "AbortError" ? new Error(`Telegram API 请求超时 (${method})`) : e;
    } finally {
        clearTimeout(timer);
    }
}

// 自动向 Telegram 注册快捷菜单命令
async function registerCommands(env) {
    try {
        await api(env.BOT_TOKEN, "deleteMyCommands", { scope: { type: "default" } });
        await api(env.BOT_TOKEN, "setMyCommands", { commands: [{ command: "start", description: "开始 / Start" }], scope: { type: "default" } });
        const sets = await getAdminSets(env);
        const admins = [...sets.auth];
        await Promise.all(admins.map(id => api(env.BOT_TOKEN, "setMyCommands", { commands: [
            { command: "start", description: "⚙️ 管理面板" },
            { command: "help", description: "📄 帮助说明" },
            ...(sets.primary.has(id) ? [
                { command: "reset", description: "重置用户验证和审批" },
                { command: "review", description: "查看或处理待审批用户" },
                { command: "whitelist", description: "管理免验证白名单" }
            ] : []),
            { command: "ban", description: "封禁当前话题用户" },
            { command: "unban", description: "解除当前话题用户封禁" },
            { command: "card", description: "刷新当前用户资料卡" },
            { command: "terminate", description: "删除当前用户话题" }
        ], scope: { type: "chat", chat_id: id } })));
    } catch (e) { console.error("Register Commands Failed:", e); }
}

// 全局更新对象分发调度中心
async function handleUpdate(update, env, ctx) {
    if (!(await claimUpdate(update?.update_id, env))) {
        console.log("Duplicate update ignored:", update?.update_id);
        return;
    }

    const msg = update.message || update.edited_message;
    if (!msg) return update.callback_query ? handleCallback(update.callback_query, env) : null;

    // 监听管理员侧的消息变更事件
    if (update.edited_message && msg.chat.id.toString() === env.ADMIN_GROUP_ID) {
        return handleAdminEdit(msg, env);
    }

    if (msg.chat.type === "private") {
        const id = msg.chat.id.toString();
        const trusted = await isAuthAdmin(id, env);
        let policy = { admission: false, rateLimits: false };
        let preloadedUser = null;
        if (!trusted) {
            [policy, preloadedUser] = await Promise.all([getContactPolicy(env), getUser(id, env)]);
        }
        const access = { trusted, approvalRequired: policy.admission, rateLimits: policy.rateLimits };
        return update.edited_message ? handleEdit(msg, env, access, preloadedUser) : handlePrivate(msg, env, ctx, access, preloadedUser);
    }

    if (!update.edited_message && msg.chat.id.toString() === env.ADMIN_GROUP_ID) {
        const delCmd = parseDelCommand(msg.text || msg.caption || "");
        const adminCmd = parseAdminCommand(msg.text || msg.caption || "");
        if (delCmd) {
            await handleAdminDelete(msg, env, delCmd);
        } else if (adminCmd) {
            await handleAdminCommand(msg, env, adminCmd);
        } else {
            await handleAdminReply(msg, env);
        }
    }
}

// 管理员编辑群组内消息时的逻辑，主动通知用户变更内容
async function handleAdminEdit(msg, env) {
    if (!msg.message_thread_id) return;
    const u = await sql(env, "SELECT user_id FROM users WHERE topic_id = ?", msg.message_thread_id.toString(), 'first');
    if (!u) return;

    const newText = msg.text || msg.caption || "[媒体消息]";
    await api(env.BOT_TOKEN, "sendMessage", {
        chat_id: u.user_id,
        text: `✏️ <b>对方修改了消息</b>\n内容: ${escape(newText)}`,
        parse_mode: "HTML"
    });
}

// 用户侧删除消息处理
async function handleUserDelete(msg, u, env) {
    if (!msg.reply_to_message) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: u.user_id,
            text: "⚠️ 请回复要删除的消息后使用 /del 命令",
            reply_to_message_id: msg.message_id
        });
    }

    // 检查是否是 Bot 发送的消息（管理员回复）
    if (msg.reply_to_message.from && msg.reply_to_message.from.is_bot) {
        console.log(`Delete blocked: User tried to delete bot's message`);
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: u.user_id,
            text: "❌ 您只能删除自己发送的消息，无法删除管理员回复的消息",
            reply_to_message_id: msg.message_id
        });
    }

    const targetMsgIdRaw = msg.reply_to_message.message_id;
    const targetMsgId = targetMsgIdRaw.toString();
    console.log(`Delete request: user=${u.user_id}, target_msg_raw=${targetMsgIdRaw} (type: ${typeof targetMsgIdRaw}), target_msg_str=${targetMsgId}`);

    // 查询对应的管理员侧消息ID - 尝试多种可能的格式
    let ref = await sql(env, "SELECT topic_message_id FROM messages WHERE user_id=? AND message_id=?", [u.user_id, targetMsgId], 'first');

    // 如果没找到，尝试用整数查询（以防数据库中存的是数字）
    if (!ref || !ref.topic_message_id) {
        console.log(`First query failed, trying with integer...`);
        ref = await sql(env, "SELECT topic_message_id FROM messages WHERE user_id=? AND message_id=?", [u.user_id, parseInt(targetMsgId)], 'first');
    }

    if (!ref || !ref.topic_message_id) {
        console.log(`Delete failed: No mapping found for user=${u.user_id}, msg=${targetMsgId}`);
        console.log(`Tip: Check database records with: SELECT * FROM messages WHERE user_id='${u.user_id}'`);

        // 帮助用户排查：列出该用户的最近5条消息记录
        try {
            const recentMsgs = await sql(env, "SELECT message_id, topic_message_id, text FROM messages WHERE user_id=? ORDER BY date DESC LIMIT 5", [u.user_id], 'all');
            if (recentMsgs && recentMsgs.results) {
                console.log(`Recent messages for user ${u.user_id}:`, JSON.stringify(recentMsgs.results));
            }
        } catch (e) {
            console.log(`Failed to fetch recent messages:`, e.message);
        }

        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: u.user_id,
            text: "❌ 未找到对应的消息记录，可能该消息未被转发或已被删除",
            reply_to_message_id: msg.message_id
        });
    }

    console.log(`Delete success: Found mapping topic_msg=${ref.topic_message_id}`);

    try {
        // 1. 删除被回复的目标消息（先删目标，再删命令）
        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: u.user_id,
            message_id: parseInt(targetMsgId)
        }).catch((e) => console.log("Failed to delete target msg:", e.message));

        // 2. 删除用户侧的 /del 命令消息
        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: u.user_id,
            message_id: msg.message_id
        }).catch((e) => console.log("Failed to delete /del cmd:", e.message));

        // 3. 通知管理员（引用原消息）
        await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: env.ADMIN_GROUP_ID,
            message_thread_id: u.topic_id,
            text: `🗑️ <b>用户已删除消息</b>`,
            parse_mode: "HTML",
            reply_to_message_id: parseInt(ref.topic_message_id)
        }).catch((e) => console.log("Failed to notify admin:", e.message));

        // 4. 清理数据库记录
        await sql(env, "DELETE FROM messages WHERE user_id=? AND message_id=?", [u.user_id, targetMsgId]);
        console.log(`Delete completed: Cleaned up database record`);

    } catch (e) {
        console.error("User Delete Failed:", e);
        await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: u.user_id,
            text: "❌ 删除失败，请稍后重试",
            reply_to_message_id: msg.message_id
        });
    }
}

// 管理员侧删除消息处理
async function handleAdminDelete(msg, env, delCmd = parseDelCommand(msg.text || msg.caption || "")) {
    if (!msg.message_thread_id || !(await isAuthAdmin(msg.from.id, env))) return;

    if (delCmd?.type === "all") {
        if (!(await isPrimaryAdmin(msg.from.id, env))) {
            return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: msg.chat.id,
                message_thread_id: msg.message_thread_id,
                text: "⚠️ 仅主管理员可执行 /del all"
            });
        }
        return handleAdminBatchDelete(msg, env, { all: true });
    }
    if (delCmd?.type === "count") return handleAdminBatchDelete(msg, env, { count: delCmd.count });
    if (delCmd?.type === "invalid") {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: `⚠️ 用法：回复消息使用 /del，或使用 /del N 删除最近 N 条（最多 ${MAX_BATCH_DELETE} 条），/del all 清空当前话题`
        });
    }

    if (!msg.reply_to_message) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "⚠️ 请回复要删除的消息后使用 /del 命令，或使用 /del N 删除最近 N 条"
        });
    }

    const targetTopicMsgId = msg.reply_to_message.message_id;

    // 查询对应的用户侧消息ID
    const ref = await sql(env, "SELECT user_id, message_id FROM messages WHERE topic_message_id=?", targetTopicMsgId.toString(), 'first');

    if (!ref) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "❌ 未找到对应的消息记录"
        });
    }

    try {
        // 1. 删除管理员侧消息（包括 /del 命令本身和被回复的消息）
        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: msg.chat.id,
            message_id: msg.message_id
        }).catch(() => {});

        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: msg.chat.id,
            message_id: targetTopicMsgId
        }).catch(() => {});

        // 2. 删除用户侧消息
        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: ref.user_id,
            message_id: parseInt(ref.message_id)
        }).catch(() => {});

        // 3. 清理数据库记录
        await sql(env, "DELETE FROM messages WHERE user_id=? AND message_id=?", [ref.user_id, ref.message_id]);

    } catch (e) {
        console.error("Admin Delete Failed:", e);
        await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "❌ 删除失败，请稍后重试"
        });
    }
}

async function handleAdminBatchDelete(msg, env, options = {}) {
    const userRef = await sql(env, "SELECT user_id FROM users WHERE topic_id = ?", msg.message_thread_id.toString(), 'first');
    if (!userRef?.user_id) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "❌ 当前话题未绑定用户"
        });
    }

    const u = await getUser(userRef.user_id, env);
    const keepCardMsgId = u?.user_info?.card_msg_id ? parseInt(u.user_info.card_msg_id) : null;
    const limit = Math.min(Math.max(parseInt(options.count) || 0, 1), MAX_BATCH_DELETE);
    const rows = options.all
        ? await sql(env, "SELECT rowid, message_id, topic_message_id FROM messages WHERE user_id=? ORDER BY date DESC, rowid DESC", [u.user_id], 'all')
        : await sql(env, "SELECT rowid, message_id, topic_message_id FROM messages WHERE user_id=? ORDER BY date DESC, rowid DESC LIMIT ?", [u.user_id, limit], 'all');
    const mapped = rows?.results || [];

    let adminDeleted = 0;
    let userDeleted = 0;

    try {
        // 删除管理员侧命令消息本身
        await api(env.BOT_TOKEN, "deleteMessage", {
            chat_id: msg.chat.id,
            message_id: msg.message_id
        }).catch(() => {});

        if (!mapped.length) {
            return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: msg.chat.id,
                message_thread_id: msg.message_thread_id,
                text: "❌ 当前话题没有可删除的消息记录"
            }).catch(() => {});
        }

        const topicMids = [];
        const userMids = [];
        for (const r of mapped) {
            const topicMid = parseInt(r.topic_message_id);
            const userMid = parseInt(r.message_id);
            if (Number.isFinite(topicMid) && (!keepCardMsgId || topicMid !== keepCardMsgId)) topicMids.push(topicMid);
            if (Number.isFinite(userMid)) userMids.push(userMid);
        }

        [adminDeleted, userDeleted] = await Promise.all([
            batchDeleteMessages(env.BOT_TOKEN, msg.chat.id, topicMids),
            batchDeleteMessages(env.BOT_TOKEN, u.user_id, userMids)
        ]);

        if (options.all) {
            await sql(env, "DELETE FROM messages WHERE user_id=?", [u.user_id]);
        } else if (mapped.length) {
            const rowIds = mapped.map(r => r.rowid).filter(id => id !== undefined && id !== null);
            const placeholders = rowIds.map(() => "?").join(",");
            await sql(env, `DELETE FROM messages WHERE user_id=? AND rowid IN (${placeholders})`, [u.user_id, ...rowIds]);
        }

        console.log(`Admin batch delete done: all=${!!options.all}, mapped=${mapped.length}, admin=${adminDeleted}, user=${userDeleted}`);
    } catch (e) {
        console.error("Admin Batch Delete Failed:", e);
        await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "❌ 批量删除失败，请稍后重试"
        }).catch(() => {});
    }
}

async function handleAdminCommand(msg, env, cmd) {
    if (!msg.message_thread_id || !(await isAuthAdmin(msg.from.id, env))) return;

    const targetUid = cmd.arg || (await sql(env, "SELECT user_id FROM users WHERE topic_id = ?", msg.message_thread_id.toString(), 'first'))?.user_id;
    if (!targetUid) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: "❌ 当前话题未绑定用户，也没有指定用户 ID"
        });
    }

    const u = await getUser(targetUid, env);
    if (cmd.command === "ban" || cmd.command === "unban") {
        const isBlocked = cmd.command === "ban";
        await setUserBlocked(env, targetUid, isBlocked);
        const fresh = await getUser(targetUid, env);
        await manageBlacklist(env, fresh, { id: targetUid, username: fresh.user_info.username, first_name: fresh.user_info.name }, isBlocked);
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: isBlocked ? "❌ 已封禁" : "✅ 已解封"
        });
    }

    if (cmd.command === "card") {
        const cardId = await rebuildInfoCard(env, targetUid, msg.message_thread_id.toString());
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: cardId ? "✅ 资料卡已刷新" : "❌ 资料卡刷新失败"
        });
    }

    if (cmd.command === "terminate") {
        await api(env.BOT_TOKEN, "deleteForumTopic", {
            chat_id: env.ADMIN_GROUP_ID,
            message_thread_id: msg.message_thread_id
        }).catch(() => {});
        await updUser(targetUid, { topic_id: null, topic_creating: false, topic_lock_at: null, card_info: { card_msg_id: null, card_type: null, card_photo_id: null, dummy_msg_id: null } }, env);
        await sql(env, "DELETE FROM messages WHERE user_id=?", [targetUid]);
    }
}

function hasAdmission(user) {
    return user.admission_state === 'allowlisted' ||
        (user.admission_state === 'approved' && user.user_state === 'verified');
}

async function handleAdmissionCommand(id, command, args, env) {
    const [action, target, ...extra] = args.trim().split(/\s+/).filter(Boolean);
    const db = env.TG_BOT_DB;
    const reply = text => api(env.BOT_TOKEN, "sendMessage", {
        chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }
    });
    const usage = command === 'review' ? "用法：<code>/review [list [页码] | approve|reject|revoke &lt;用户 ID&gt;]</code>" :
        "用法：<code>/whitelist [list [页码] | add|remove &lt;用户 ID&gt;]</code>";
    if (extra.length) return reply(usage);

    if (!action || action === 'list') {
        const page = Number(target || 1);
        if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return reply("请输入有效页码。");
        const reviewing = command === 'review';
        const { results } = await db.prepare(`
            SELECT user_id, admission_profile FROM users WHERE admission_state=?
            ORDER BY admission_requested_at, user_id LIMIT 21 OFFSET ?
        `).bind(reviewing ? 'pending' : 'allowlisted', (page - 1) * 20).all();
        const header = reviewing
            ? "待审批用户 · <code>/review approve|reject &lt;用户 ID&gt;</code>"
            : "白名单 · <code>/whitelist add|remove &lt;用户 ID&gt;</code>";
        const entries = results.slice(0, 20).map(row => escape([row.user_id, row.admission_profile].filter(Boolean).join(" · ")));
        if (!entries.length) entries.push("暂无用户");
        if (results.length > 20) entries.push(`下一页：<code>/${command} list ${page + 1}</code>`);
        return reply([header, ...entries].join("\n"));
    }

    if (!target || !/^[1-9]\d{0,15}$/.test(target)) return reply(usage);

    const actions = command === 'review' ? ['approve', 'reject', 'revoke'] : ['add', 'remove'];
    if (!actions.includes(action)) return reply(usage);
    const changed = await changeAdmission(action, target, env);
    if (!changed) return reply("没有符合当前操作的用户。");
    await finishAdmissionDecision(action, target, env);
    return reply(`✅ 已更新用户 ${target} 的准入状态。`);
}

async function changeAdmission(action, target, env, revision = null) {
    const db = env.TG_BOT_DB;
    if (action === 'add') {
        const result = await db.prepare(`
            INSERT INTO users (user_id, admission_state, admission_requested_at) VALUES (?, 'allowlisted', ?)
            ON CONFLICT(user_id) DO UPDATE SET admission_state='allowlisted',
                admission_profile=NULL, admission_requested_at=excluded.admission_requested_at
            WHERE users.admission_state<>'allowlisted'
        `).bind(target, Date.now()).run();
        return result.meta.changes > 0;
    }
    const previous = action === 'remove' ? 'allowlisted' : action === 'revoke' ? 'approved' : 'pending';
    const next = action === 'remove' ? 'none' : action === 'approve' ? 'approved' : 'rejected';
    const result = await db.prepare(`
        UPDATE users SET admission_state=?,
            admission_requested_at=CASE WHEN ? IN ('approved', 'rejected') THEN admission_requested_at END
        WHERE user_id=? AND admission_state=?
            AND (? IS NULL OR COALESCE(admission_requested_at, 0)=?)
            AND (?='allowlisted' OR user_state='verified')
            AND (?<>'approved' OR (COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0))
    `).bind(next, next, target, previous, revision, revision, previous, next).run();
    return result.meta.changes > 0;
}

async function notifyAdmissionDecision(action, target, env) {
    if (action !== 'approve' && action !== 'reject') return;
    await api(env.BOT_TOKEN, "sendMessage", {
        chat_id: target,
        text: action === 'approve' ? "✅ 审批已通过。等待期间的消息会陆续转发，您也可以继续发送。" : "❌ 您的联系申请未通过。"
    }).catch(error => console.warn("Approval notification failed:", error.message));
}

async function requestAdmission(id, profile, env, message = null) {
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ");
    const label = [name, profile?.username && `@${profile.username}`].filter(Boolean).join(" ")
        .replace(/\s+/g, " ").slice(0, 120);
    const db = env.TG_BOT_DB;
    const transition = db.prepare(`
        UPDATE users SET admission_state='pending', admission_profile=?, admission_requested_at=?,
            review_card_id=NULL, review_card_count=NULL, review_card_lease=NULL
        WHERE user_id=? AND user_state='verified' AND admission_state='none'
            AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
    `).bind(label, Date.now(), id);
    const shouldQueue = message && isQueuedContactMessage(message);
    const [result, queued] = shouldQueue
        ? await db.batch([transition, contactQueueInsert(id, message, env)])
        : [await transition.run()];
    if (shouldQueue && !queued.meta.changes && !result.meta.changes) {
        const fresh = await getUser(id, env);
        if (hasAdmission(fresh) && !fresh.is_blocked && !fresh.is_muted) return relayApprovedContact(message, fresh, env);
    }
    await Promise.all([
        refreshReviewCard(id, env).catch(error => console.warn("Review card pending retry:", error.message)),
        result.meta.changes && api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: `✅ 已提交联系申请。\n${PENDING_CONTACT_HINT}`
        }).catch(error => console.warn("Application acknowledgement failed:", error.message))
    ]);
}

const rtBold = text => ({ type: "bold", text });
const rtCode = text => ({ type: "code", text: String(text ?? "") });
const rtUrl = (url, text) => url ? { type: "url", text, url } : text;
const blkHeading = (text, size = 4) => ({ type: "heading", size, text });
const blkP = text => ({ type: "paragraph", text });
const blkDivider = () => ({ type: "divider" });
const blkList = items => ({ type: "list", items: items.map(item => ({ blocks: [blkP(item)] })) });
const blkQuote = blocks => ({ type: "blockquote", blocks });
const blkPhoto = fileId => ({ type: "photo", photo: { type: "photo", media: fileId } });

function isMediaRichError(error) {
    return /media|photo|file_id|wrong file/i.test(String(error?.message || ""));
}

const REVIEW_TOPIC_KEY = 'review_topic_id';
const REVIEW_LEASE_MS = 180000;
const REVIEW_BATCH_SIZE = 10;
const REVIEW_CARD_VERSION = 4;
const REVIEW_PREVIEW_SIZE = 5;
const REVIEW_PREVIEW_SNIPPET_LEN = 200;
const PENDING_CONTACT_HINT = "你现在就可以发送消息，审批通过后会按顺序转发给对方。";

function isQueuedContactMessage(msg) {
    return msg.text !== '/start' && !parseDelCommand(msg.text || "");
}

function contactQueueInsert(id, msg, env, afterApproval = false) {
    return env.TG_BOT_DB.prepare(`
        INSERT OR IGNORE INTO admission_queue (user_id, message_id, payload)
        SELECT user_id, ?, ? FROM users WHERE user_id=?
            AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
            AND ((?=0 AND admission_state='pending' AND user_state='verified') OR
                (?=1 AND (admission_state='allowlisted' OR (admission_state='approved' AND user_state='verified'))
                    AND EXISTS (SELECT 1 FROM admission_queue WHERE user_id=? AND failed_at IS NULL)))
    `).bind(msg.message_id, JSON.stringify(msg), id, Number(afterApproval), Number(afterApproval), id);
}

async function relayApprovedContact(msg, user, env) {
    if (user.review_has_queue) {
        const queued = await contactQueueInsert(user.user_id, msg, env, true).run();
        if (queued.meta.changes) return drainAdmissionQueue(user.user_id, env);
        user = await getUser(user.user_id, env);
        if (!hasAdmission(user) || user.is_blocked || user.is_muted || user.review_has_queue) return;
    }
    return handleVerifiedMsg(msg, user, env);
}

async function getReviewTopic(env, create = false) {
    const db = env.TG_BOT_DB;
    const row = await db.prepare("SELECT value FROM config WHERE key=?").bind(REVIEW_TOPIC_KEY).first();
    if (/^[1-9]\d*$/.test(row?.value || '')) return Number(row.value);
    if (!create) return null;

    const now = Date.now();
    const lease = `creating:${now + REVIEW_LEASE_MS}`;
    const claimed = await db.prepare(`
        INSERT INTO config (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value
        WHERE config.value='' OR (config.value LIKE 'creating:%' AND CAST(substr(config.value, 10) AS INTEGER)<=?)
    `).bind(REVIEW_TOPIC_KEY, lease, now).run();
    if (!claimed.meta.changes) return null;
    try {
        const topic = await api(env.BOT_TOKEN, "createForumTopic", {
            chat_id: env.ADMIN_GROUP_ID, name: "待审批"
        }, 0, false);
        if (!topic?.message_thread_id) throw new Error("待审批话题未创建");
        await db.prepare("UPDATE config SET value=? WHERE key=? AND value=?")
            .bind(String(topic.message_thread_id), REVIEW_TOPIC_KEY, lease).run();
        return topic.message_thread_id;
    } catch (error) {
        await db.prepare("DELETE FROM config WHERE key=? AND value=?").bind(REVIEW_TOPIC_KEY, lease).run();
        throw error;
    }
}

function formatShanghaiTime(ms) {
    return new Date(ms).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai', hour12: false
    });
}

function extractReviewUsername(profile) {
    const match = String(profile || "").trim().match(/(?:^|\s)@([a-zA-Z0-9_]{4,32})$/);
    return match ? match[1] : "";
}

function buildReviewProfileRow(id, profile, allowUserLink = true) {
    const username = extractReviewUsername(profile);
    if (username) return [{ text: "👤 访问个人主页", url: `https://t.me/${username}` }];
    if (allowUserLink && id) return [{ text: "👤 访问个人主页", url: `tg://user?id=${id}` }];
    return null;
}

async function callReviewCardApi(env, method, buildBody, extra = {}, retryAmbiguous = true) {
    try {
        return await api(env.BOT_TOKEN, method, { ...buildBody(true), ...extra }, 0, retryAmbiguous);
    } catch (error) {
        if (isButtonUserPrivacyError(error)) {
            return api(env.BOT_TOKEN, method, { ...buildBody(false), ...extra }, 0, retryAmbiguous);
        }
        throw error;
    }
}

function buildReviewCardBody(id, row, total, env, allowUserLink = true) {
    const requested = formatShanghaiTime(row.admission_requested_at);
    const profileRow = buildReviewProfileRow(id, row.admission_profile, allowUserLink);
    const actionRow = [
        { text: "预览消息", callback_data: `reviewcard:preview:${id}:${row.admission_requested_at}` },
        { text: "拒绝", callback_data: `reviewcard:reject:${id}:${row.admission_requested_at}` },
        { text: "批准", callback_data: `reviewcard:approve:${id}:${row.admission_requested_at}` }
    ];
    return {
        chat_id: env.ADMIN_GROUP_ID,
        rich_message: {
            blocks: [
                blkHeading("📥 联系申请", 4),
                blkList([
                    ["用户：", rtUrl(`tg://user?id=${id}`, row.admission_profile || "未提供昵称")],
                    ["Telegram ID：", rtCode(id)],
                    ["申请时间：", rtCode(requested)],
                    ["待转发：", `${total} 条`]
                ])
            ],
            skip_entity_detection: true
        },
        reply_markup: { inline_keyboard: profileRow ? [profileRow, actionRow] : [actionRow] }
    };
}

function buildReviewPreviewBody(id, row, previewRows, env, allowUserLink = true) {
    const total = row.review_queue_count ?? previewRows.length;
    const requested = formatShanghaiTime(row.admission_requested_at);
    const rawLines = previewRows.length ? formatReviewPreviewLines(previewRows) : [];
    const safeLines = [];
    let used = 0;
    for (const line of rawLines) {
        const remaining = 3400 - used - (safeLines.length ? 1 : 0);
        if (remaining <= 1) break;
        if (line.length > remaining) {
            safeLines.push(`${line.slice(0, remaining - 1).toWellFormed()}…`);
            break;
        }
        safeLines.push(line);
        used += line.length + (safeLines.length > 1 ? 1 : 0);
    }
    const profileRow = buildReviewProfileRow(id, row.admission_profile, allowUserLink);
    const actionRow = [
        { text: "返回审批", callback_data: `reviewcard:back:${id}:${row.admission_requested_at}` }
    ];
    const blocks = [
        blkHeading("📥 联系申请 · 消息预览", 4),
        blkList([
            ["用户：", rtUrl(`tg://user?id=${id}`, row.admission_profile || "未提供昵称")],
            ["Telegram ID：", rtCode(id)],
            ["申请时间：", rtCode(requested)],
            ["待转发：", `${total} 条`]
        ]),
        blkDivider(),
        ...(safeLines.length
            ? [blkP(rtBold("最近待转发消息")), blkQuote(safeLines.map(blkP))]
            : [blkP("暂无可预览的待转发消息。")])
    ];
    return {
        chat_id: env.ADMIN_GROUP_ID,
        rich_message: { blocks, skip_entity_detection: true },
        reply_markup: { inline_keyboard: profileRow ? [profileRow, actionRow] : [actionRow] }
    };
}

async function refreshReviewCard(id, env) {
    const db = env.TG_BOT_DB;
    const now = Date.now();
    const lease = now + REVIEW_LEASE_MS;
    const row = await db.prepare(`
        UPDATE users SET review_card_lease=? WHERE user_id=? AND admission_state='pending'
            AND COALESCE(review_card_lease, 0)<=?
        RETURNING admission_profile, admission_requested_at, review_card_id, review_card_count, review_card_version, review_queue_count
    `).bind(lease, id, now).first();
    if (!row) return;

    let topic;
    try {
        topic = await getReviewTopic(env, true);
        if (!topic) return;
        let cardId = row.review_card_id;
        let shownCount = row.review_card_count;
        let version = row.review_card_version;
        let total = row.review_queue_count;
        for (let pass = 0; pass < 2; pass++) {
            if (cardId && shownCount === total && version === REVIEW_CARD_VERSION) return;
            const buildBody = allowUserLink => buildReviewCardBody(id, row, total, env, allowUserLink);
            if (cardId) {
                try {
                    await callReviewCardApi(env, "editMessageText", buildBody, { message_id: cardId });
                } catch (error) {
                    if (isMessageMissing(error)) cardId = null;
                    else if (!isMessageNotModified(error)) throw error;
                }
            }
            if (!cardId) {
                const card = await callReviewCardApi(env, "sendRichMessage", buildBody, { message_thread_id: topic }, false);
                cardId = card.message_id;
            }
            const saved = await db.prepare(`
                UPDATE users SET review_card_id=?, review_card_count=?, review_card_version=?
                WHERE user_id=? AND admission_state='pending' AND review_card_lease=? AND admission_requested_at=?
                RETURNING review_queue_count
            `).bind(cardId, total, REVIEW_CARD_VERSION, id, lease, row.admission_requested_at).first();
            if (!saved) return;
            shownCount = total;
            version = REVIEW_CARD_VERSION;
            total = saved.review_queue_count;
        }
    } catch (error) {
        if (topic && isTopicMissing(error)) {
            await db.batch([
                db.prepare(`
                    UPDATE users SET review_card_id=NULL, review_card_count=NULL
                    WHERE admission_state='pending' AND EXISTS (SELECT 1 FROM config WHERE key=? AND value=?)
                `).bind(REVIEW_TOPIC_KEY, String(topic)),
                db.prepare("DELETE FROM config WHERE key=? AND value=?").bind(REVIEW_TOPIC_KEY, String(topic))
            ]);
        }
        throw error;
    } finally {
        await db.prepare("UPDATE users SET review_card_lease=NULL WHERE user_id=? AND review_card_lease=?")
            .bind(id, lease).run();
    }
}

async function finishAdmissionDecision(action, id, env, reviewCard = null) {
    await Promise.all([
        notifyAdmissionDecision(action, id, env),
        (action === 'approve' || action === 'reject') && settleReviewCard(action, id, env, reviewCard)
            .catch(error => console.warn("Review card status update failed:", error.message)),
        (action === 'approve' || action === 'add') && drainAdmissionQueue(id, env)
    ]);
}

async function settleReviewCard(action, id, env, reviewCard = null) {
    const row = reviewCard?.review_card_id ? reviewCard : await env.TG_BOT_DB.prepare(
        "SELECT admission_profile, admission_requested_at, review_card_id FROM users WHERE user_id=? AND admission_state=?"
    ).bind(id, action === 'approve' ? 'approved' : 'rejected').first();
    if (!row?.review_card_id) return;
    const items = [
        ["用户：", rtUrl(`tg://user?id=${id}`, row.admission_profile || "未提供昵称")],
        ["Telegram ID：", rtCode(id)]
    ];
    if (row.admission_requested_at) {
        items.push(["申请时间：", rtCode(formatShanghaiTime(row.admission_requested_at))]);
    }
    items.push([action === 'approve' ? "批准时间：" : "审批时间：", rtCode(formatShanghaiTime(Date.now()))]);
    const blocks = [
        blkHeading(action === 'approve' ? "✅ 已批准" : "❌ 已拒绝，待转发消息已清空", 4),
        blkList(items)
    ];
    const buildBody = allowUserLink => {
        const profileRow = buildReviewProfileRow(id, row.admission_profile, allowUserLink);
        return {
            chat_id: env.ADMIN_GROUP_ID,
            rich_message: { blocks, skip_entity_detection: true },
            reply_markup: { inline_keyboard: profileRow ? [profileRow] : [] }
        };
    };
    return callReviewCardApi(env, "editMessageText", buildBody, { message_id: row.review_card_id });
}

function formatReviewPreviewLines(results) {
    return results.slice().reverse().map(({ payload }, index) => {
        const msg = safeParse(payload);
        const kind = [
            ['photo', '图片'], ['video', '视频'], ['document', '文件'], ['animation', '动图'],
            ['audio', '音频'], ['voice', '语音'], ['video_note', '视频消息'], ['sticker', '贴纸'],
            ['location', '位置'], ['contact', '名片'], ['poll', '投票']
        ].find(([field]) => msg[field])?.[1];
        const content = String(msg.text || msg.caption || "")
            .replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
        const snippet = content.length > REVIEW_PREVIEW_SNIPPET_LEN
            ? `${content.slice(0, REVIEW_PREVIEW_SNIPPET_LEN - 1).toWellFormed()}…` : content;
        return `${index + 1}. ${[kind && `[${kind}]`, snippet].filter(Boolean).join(" ") || "[其他消息]"}`;
    });
}

async function handleReviewCardCallback(cb, env) {
    const [, action, id, revision] = cb.data.split(':');
    const msg = cb.message;
    const answer = (text = "", show_alert = false) => api(env.BOT_TOKEN, "answerCallbackQuery", {
        callback_query_id: cb.id, ...(text ? { text } : {}), show_alert
    });
    if (!msg || String(msg.chat.id) !== String(env.ADMIN_GROUP_ID) || !(await isPrimaryAdmin(cb.from.id, env))) {
        return answer("无审批权限。", true);
    }
    if (!['preview', 'back', 'approve', 'reject'].includes(action) || !/^[1-9]\d{0,15}$/.test(id || '') ||
        !/^\d{1,15}$/.test(revision || '')) return answer("审批卡已失效。", true);

    const db = env.TG_BOT_DB;
    const rev = Number(revision);
    const queries = [
        db.prepare("SELECT value FROM config WHERE key=?").bind(REVIEW_TOPIC_KEY),
        db.prepare(`
            SELECT admission_profile, admission_requested_at, review_card_id, review_queue_count
            FROM users WHERE user_id=? AND admission_state='pending' AND admission_requested_at=?
        `).bind(id, rev)
    ];
    if (action === 'preview') {
        queries.push(db.prepare(`
            SELECT payload FROM admission_queue
            WHERE user_id=? AND failed_at IS NULL
            ORDER BY message_id DESC LIMIT ?
        `).bind(id, REVIEW_PREVIEW_SIZE));
    }
    const batchResults = await db.batch(queries);
    const topicVal = batchResults[0]?.results?.[0]?.value || '';
    const topic = /^[1-9]\d*$/.test(topicVal) ? Number(topicVal) : null;
    if (!topic || msg.message_thread_id !== topic) return answer("无审批权限。", true);

    const card = batchResults[1]?.results?.[0] || null;
    if (card?.review_card_id !== msg.message_id) return answer("审批卡已失效。", true);

    if (action === 'preview' || action === 'back') {
        const buildBody = allowUserLink => action === 'preview'
            ? buildReviewPreviewBody(id, card, batchResults[2]?.results || [], env, allowUserLink)
            : buildReviewCardBody(id, card, card.review_queue_count ?? 0, env, allowUserLink);
        return Promise.all([
            answer().catch(error => console.warn("Review card acknowledgement failed:", error.message)),
            callReviewCardApi(env, "editMessageText", buildBody, { message_id: msg.message_id })
                .catch(error => { if (!isMessageNotModified(error)) throw error; })
        ]);
    }

    const [changed] = await Promise.all([
        changeAdmission(action, id, env, rev),
        action === 'approve' && !CACHE.ts ? getCfg('block_keywords', env).catch(() => {}) : null
    ]);
    return Promise.all([
        answer(changed ? "已处理。" : "申请状态已变化或当前无法操作。")
            .catch(error => console.warn("Review card acknowledgement failed:", error.message)),
        changed && finishAdmissionDecision(action, id, env, card)
    ]);
}

async function drainAdmissionQueue(id, env) {
    const db = env.TG_BOT_DB;
    const now = Date.now();
    const lease = now + REVIEW_LEASE_MS;
    const claimStmt = db.prepare(`
        UPDATE users SET review_drain_lease=?, review_drain_at=? WHERE user_id=? AND COALESCE(review_drain_lease, 0)<=?
            AND (admission_state='allowlisted' OR (admission_state='approved' AND user_state='verified'))
            AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
            AND EXISTS (SELECT 1 FROM admission_queue WHERE user_id=? AND failed_at IS NULL)
    `).bind(lease, now, id, now, id);
    const nextMessage = db.prepare(`
        SELECT users.*, queue.message_id AS queued_message_id, queue.payload, messages.topic_message_id
        FROM admission_queue AS queue JOIN users USING (user_id)
        LEFT JOIN messages ON messages.user_id=queue.user_id AND messages.message_id=CAST(queue.message_id AS TEXT)
        WHERE queue.user_id=? AND queue.failed_at IS NULL AND users.review_drain_lease=?
            AND (users.admission_state='allowlisted' OR (users.admission_state='approved' AND users.user_state='verified'))
            AND COALESCE(users.is_blocked, 0)=0 AND COALESCE(users.is_muted, 0)=0
        ORDER BY queue.message_id LIMIT 1
    `);
    const [[claimed, firstBatch]] = await Promise.all([
        db.batch([claimStmt, nextMessage.bind(id, lease)]),
        !CACHE.ts ? getCfg('block_keywords', env).catch(() => {}) : null
    ]);
    if (!claimed?.meta?.changes) return;
    try {
        let cardEnsured = false;
        for (let i = 0; i < REVIEW_BATCH_SIZE; i++) {
            const row = i === 0 ? (firstBatch?.results?.[0] || null) : await nextMessage.bind(id, lease).first();
            if (!row) break;
            const { queued_message_id: messageId, payload, topic_message_id: mappedId, ...storedUser } = row;
            const user = hydrateUser(storedUser);
            let dequeued = false;
            if (!mappedId) {
                const msg = JSON.parse(payload);
                try {
                    if (await passesMessageFilters(msg, user, env)) {
                        await relayToTopic(msg, user, env, true, cardEnsured);
                        cardEnsured = !!(user.topic_id && user.user_info?.card_msg_id);
                        dequeued = true;
                    }
                } catch (error) {
                    if (!/message (to copy not found|can.t be copied)|wrong (file identifier|remote file)|file reference expired/i.test(error.message)) throw error;
                    await db.prepare("UPDATE admission_queue SET failed_at=? WHERE user_id=? AND message_id=?")
                        .bind(Date.now(), id, messageId).run();
                    if (user.topic_id) await api(env.BOT_TOKEN, "sendMessage", {
                        chat_id: env.ADMIN_GROUP_ID, message_thread_id: user.topic_id,
                        text: `⚠️ Telegram 无法补发消息 ${messageId}，原始记录已保留。`
                    }).catch(() => {});
                    continue;
                }
            }
            if (!dequeued) {
                await db.prepare("DELETE FROM admission_queue WHERE user_id=? AND message_id=?")
                    .bind(id, messageId).run();
            }
        }
    } catch (error) {
        console.warn("Queued contact message pending retry:", error.message);
    } finally {
        await db.prepare("UPDATE users SET review_drain_lease=NULL WHERE user_id=? AND review_drain_lease=?")
            .bind(id, lease).run();
    }
}

async function processAdmissionJobs(env) {
    await dbInit(env);
    const db = env.TG_BOT_DB;
    const hasWork = await db.prepare(`
        SELECT
            EXISTS (SELECT 1 FROM admission_queue WHERE failed_at IS NULL) AS has_queue,
            EXISTS (SELECT 1 FROM users WHERE admission_state='pending') AS has_pending
    `).first();
    if (!hasWork?.has_queue && !hasWork?.has_pending) return;

    const now = Date.now();
    const { admission } = hasWork.has_pending ? await getContactPolicy(env) : { admission: false };
    const [cards, deliveries] = await Promise.all([
        admission ? db.prepare(`
            SELECT user_id FROM users WHERE admission_state='pending' AND COALESCE(review_card_lease, 0)<=?
                AND (review_card_id IS NULL OR review_card_version<>? OR review_card_count IS NOT review_queue_count)
            ORDER BY admission_requested_at LIMIT 4
        `).bind(now, REVIEW_CARD_VERSION).all() : { results: [] },
        hasWork.has_queue ? db.prepare(`
            SELECT u.user_id FROM (SELECT DISTINCT user_id FROM admission_queue WHERE failed_at IS NULL) q
            JOIN users u ON u.user_id = q.user_id
            WHERE COALESCE(u.review_drain_lease, 0)<=?
                AND (u.admission_state='allowlisted' OR (u.admission_state='approved' AND u.user_state='verified'))
                AND COALESCE(u.is_blocked, 0)=0 AND COALESCE(u.is_muted, 0)=0
            ORDER BY u.review_drain_at, u.user_id LIMIT 2
        `).bind(now).all() : { results: [] }
    ]);
    const results = await Promise.allSettled([
        ...cards.results.map(row => refreshReviewCard(row.user_id, env)),
        ...deliveries.results.map(row => drainAdmissionQueue(row.user_id, env))
    ]);
    for (const result of results) {
        if (result.status === 'rejected') console.warn("Admission job failed:", result.reason?.message);
    }
}

// 私聊消息处理总线 (用户侧逻辑入口)
async function handlePrivate(msg, env, ctx, { trusted, approvalRequired, rateLimits }, preloadedUser = null) {
    const id = msg.chat.id.toString();
    const text = msg.text || "";
    const isAdm = await isPrimaryAdmin(id, env);
    const admissionCommand = text.trim().match(/^\/(review|whitelist)(?=\s|$)([\s\S]*)$/);
    if (admissionCommand) {
        if (isAdm) return handleAdmissionCommand(id, admissionCommand[1], admissionCommand[2], env);
        return;
    }
    if (isAdm && /^\/reset(?:\s|$)/.test(text)) {
        const target = text.trim().match(/^\/reset\s+([1-9]\d*)$/)?.[1];
        if (!target) return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: "用法：<code>/reset &lt;用户 ID&gt;</code>", parse_mode: "HTML"
        });
        const result = await env.TG_BOT_DB.prepare(`
            UPDATE users SET user_state='new', qa_question=NULL,
                admission_state=CASE WHEN admission_state='allowlisted' THEN 'allowlisted' ELSE 'none' END,
                admission_profile=NULL, admission_requested_at=NULL,
                user_info_json=json_remove(COALESCE(user_info_json, '{}'), '$.verify_nonce', '$.verify_nonce_ts')
            WHERE user_id=?
        `).bind(target).run();
        const response = result.meta.changes > 0 ? `✅ 已重置用户 ${target} 的验证和审批状态` : "未找到该用户";
        return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: response });
    }
    if (isAdm && text === "/start") {
        await clearAdmissionDraft(id, env);
        ctx?.waitUntil?.(registerCommands(env));
        return handleAdminConfig(id, null, 'menu', null, null, env);
    }
    if (isAdm && text === "/help") {
        return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "ℹ️ <b>帮助</b>\n• 回复消息即对话\n• <code>/start</code> 打开面板\n• <code>/review</code> 查看待审批用户\n• <code>/whitelist</code> 管理白名单\n• <code>/reset</code> 重置验证和审批\n• <code>/del</code>、<code>/del N</code>、<code>/del all</code> 删除消息\n• 管理群话题内支持 <code>/ban</code> <code>/unban</code> <code>/card</code> <code>/terminate</code>", parse_mode: "HTML" });
    }

    const u = preloadedUser || await getUser(id, env);
    if (u.is_blocked || u.is_muted) return;
    if (isAdm) {
        const savedState = await getCfg(`admin_state:${id}`, env);
        const state = safeParse(savedState);
        if (state?.action === 'admission_add') return handleAdmissionInput(id, msg, state, savedState, env);
        if (state?.action === 'input') return handleAdminInput(id, msg, state, env);
    }

    const canRelay = trusted || (approvalRequired ? hasAdmission(u) : u.user_state === 'verified');
    if (!canRelay) {
        if (approvalRequired && (u.admission_state === 'pending' || u.admission_state === 'rejected')) {
            if (text === "/start") return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: id, text: u.admission_state === 'pending'
                    ? `⏳ 您的联系申请正在等待审批。\n${PENDING_CONTACT_HINT}` : "❌ 您的联系申请未通过。"
            });
            if (u.admission_state === 'pending' && isQueuedContactMessage(msg)) {
                const queued = await contactQueueInsert(id, msg, env).run();
                if (!queued.meta.changes) {
                    const fresh = await getUser(id, env);
                    if (hasAdmission(fresh) && !fresh.is_blocked && !fresh.is_muted) return relayApprovedContact(msg, fresh, env);
                    return;
                }
                await refreshReviewCard(id, env).catch(error => console.warn("Review card pending retry:", error.message));
            }
            return;
        }
        if (u.user_state === 'verified') return requestAdmission(id, msg.from, env, msg);

        const isCaptchaOn = await getBool('enable_verify', env);
        const isQAOn = await getBool('enable_qa_verify', env);
        if (!isCaptchaOn && !isQAOn) {
            await updUser(id, { user_state: 'verified' }, env);
            if (approvalRequired) return requestAdmission(id, msg.from, env, msg);
        } else {
            if (text === "/start" || (u.user_state === 'pending_verification' && isQAOn && text)) {
                if (Number(u.qa_locked_until) > Date.now()) return sendVerificationLock(id, u.qa_locked_until, env);
                if (text === "/start") {
                    if (rateLimits && !(await withinRateLimit(env, `verify:start:${id}`, await verificationRate('verify_start_per_minute', env)))) return;
                    if (u.user_state === 'pending_verification' && isQAOn) return offerQuestion(id, u.qa_question, env);
                    return sendStart(id, msg, env, approvalRequired);
                }
                return verifyAnswer(id, msg, u, env, rateLimits);
            }
            const now = Date.now();
            if (now - (CACHE.warn_cd[id] || 0) < 3000) return;
            if (Object.keys(CACHE.warn_cd).length > 500) {
                for (const [uid, ts] of Object.entries(CACHE.warn_cd)) {
                    if (now - ts >= 3000) delete CACHE.warn_cd[uid];
                }
            }
            CACHE.warn_cd[id] = now;
            return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: id, text: "❗️ 请发送 /start 完成验证。", reply_to_message_id: msg.message_id
            });
        }
    }

    if (text === "/start") {
        if (u.topic_id) await syncTopicProfile(u, msg.from, env);
        return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "✅ 现在可以发送消息联系管理员。" });
    }
    if (!isAdm && text === "/del") return handleUserDelete(msg, u, env);
    if (!isAdm && parseDelCommand(text)) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: "⚠️ 用户侧只能回复要删除的消息后使用 /del 命令",
            reply_to_message_id: msg.message_id
        });
    }
    if (approvalRequired && !trusted) return relayApprovedContact(msg, u, env);
    return handleVerifiedMsg(msg, u, env);
}

// 首次接入：渲染欢迎页面与验证环节
async function sendStart(id, msg, env, approvalRequired) {
    let welcomeRaw = await getCfg('welcome_msg', env);
    const nameDisplay = escape(msg.from.first_name || "用户");

    let mediaConfig = null;
    let welcomeText = welcomeRaw;
    try {
        if (welcomeRaw.trim().startsWith('{')) {
            mediaConfig = safeParse(welcomeRaw, null);
            if(mediaConfig) welcomeText = mediaConfig.caption || "";
        }
    } catch {}

    welcomeText = welcomeText.replace(/{name}|{user}/g, nameDisplay);

    try {
        if (mediaConfig && mediaConfig.type) {
            const method = `send${mediaConfig.type.charAt(0).toUpperCase() + mediaConfig.type.slice(1)}`;
            let body = { chat_id: id, caption: welcomeText, parse_mode: "HTML" };
            if (mediaConfig.type === 'photo') body.photo = mediaConfig.file_id;
            else if (mediaConfig.type === 'video') body.video = mediaConfig.file_id;
            else if (mediaConfig.type === 'animation') body.animation = mediaConfig.file_id;
            else body = { chat_id: id, text: welcomeText, parse_mode: "HTML" };
            await api(env.BOT_TOKEN, method, body);
        } else {
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: welcomeText, parse_mode: "HTML" });
        }
    } catch (e) {
        await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "Welcome!", parse_mode: "HTML" });
    }

    const url = (env.WORKER_URL || "").replace(/\/$/, '');
    const mode = await getCfg('captcha_mode', env);
    const hasKeys = mode === 'recaptcha'
        ? env.RECAPTCHA_SITE_KEY && env.RECAPTCHA_SECRET_KEY
        : env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY;
    const isCaptchaOn = await getBool('enable_verify', env);
    const isQAOn = await getBool('enable_qa_verify', env);

    if (isCaptchaOn && (!url || !hasKeys)) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: "⚠️ 网页验证暂时不可用，请联系管理员检查配置"
        });
    }
    if (isCaptchaOn) {
        const nonce = genNonce();
        const result = await env.TG_BOT_DB.prepare(`
            UPDATE users SET user_state='pending_turnstile', qa_question=NULL,
                user_info_json=json_set(COALESCE(user_info_json, '{}'), '$.verify_nonce', ?, '$.verify_nonce_ts', ?)
            WHERE user_id=? AND user_state<>'verified' AND (?=0 OR admission_state='none')
                AND (user_state<>'pending_verification' OR ?=0) AND COALESCE(qa_locked_until, 0)<=?
                AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
        `).bind(nonce, Date.now(), id, Number(approvalRequired), Number(isQAOn), Date.now()).run();
        if (!result.meta.changes) return;
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id,
            text: "🛡️ <b>安全验证</b>\n请点击下方按钮完成人机验证以继续。",
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "点击进行验证", web_app: { url: `${url}/verify?user_id=${encodeURIComponent(id)}&nonce=${encodeURIComponent(nonce)}` } }]] }
        });
    } else if (isQAOn) {
        const result = await env.TG_BOT_DB.prepare(`
            UPDATE users SET user_state='pending_verification', qa_question=NULL
            WHERE user_id=? AND user_state NOT IN ('verified', 'pending_verification') AND (?=0 OR admission_state='none')
                AND COALESCE(qa_locked_until, 0)<=?
                AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
        `).bind(id, Number(approvalRequired), Date.now()).run();
        if (!result.meta.changes) return;
        return offerQuestion(id, null, env);
    }
}

function getForwardSource(msg) {
    const origin = msg.forward_origin;
    if (origin?.type === 'channel') return 'channel';
    if (origin?.type === 'chat') return origin.sender_chat?.type === 'channel' ? 'channel' : 'group';
    if (origin?.type === 'user' || origin?.type === 'hidden_user') return 'user';
    if (msg.forward_from_chat) return msg.forward_from_chat.type === 'channel' ? 'channel' : 'group';
    if (msg.forward_from || msg.forward_sender_name) return 'user';
    return origin ? 'unknown' : null;
}

async function passesMessageFilters(msg, u, env) {
    const id = u.user_id;
    const text = msg.text || msg.caption || "";
    if (text) {
        const kws = await getJsonCfg('block_keywords', env);
        if ((Array.isArray(kws) ? kws : []).some(k => safeRegexTest(k, text))) {
            const configured = Number.parseInt(await getCfg('block_threshold', env), 10);
            const threshold = Number.isSafeInteger(configured) && configured > 0 ? configured : 5;
            const violation = await env.TG_BOT_DB.prepare(`
                UPDATE users SET block_count = COALESCE(block_count, 0) + 1,
                    is_blocked = CASE WHEN COALESCE(block_count, 0) + 1 >= ? THEN 1 ELSE 0 END
                WHERE user_id = ? AND COALESCE(is_blocked, 0) = 0
                RETURNING block_count, is_blocked
            `).bind(threshold, id).first();
            if (!violation) return false;
            if (violation.is_blocked) await manageBlacklist(env, u, msg.from, true);
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: violation.is_blocked
                ? "❌ 已封禁 (发送 /start 可申请解封)" : `⚠️ 屏蔽词 (${violation.block_count}/${threshold})` });
            return false;
        }
    }

    if (await isAuthAdmin(id, env)) return true;
    const contentType = MSG_TYPES.find(type => type.check(msg));
    const types = contentType ? [contentType] : [];
    const source = getForwardSource(msg);
    const hasLink = [...(msg.entities || []), ...(msg.caption_entities || [])]
        .some(entity => ['url', 'text_link', 'email'].includes(entity.type));
    if (hasLink) types.push({ key: 'enable_link_forwarding', name: "链接" });
    if (source) {
        types.push({ key: 'enable_forward_forwarding', name: "转发消息" });
        if (source !== 'unknown') types.push({ key: `enable_${source}_forwarding`, name: "此来源的转发消息" });
    }
    if (!types.length && text) types.push({ key: 'enable_text_forwarding', name: "纯文本" });
    for (const type of types) {
        if (await getBool(type.key, env)) continue;
        await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: `⚠️ 不接收 ${type.name}` });
        return false;
    }
    return true;
}

// 正常态用户消息防线：敏感词与类型拦截器
async function handleVerifiedMsg(msg, u, env) {
    const id = u.user_id, text = msg.text || msg.caption || "";

    // 如果用户之前被标记为屏蔽 Bot，但现在能发消息，说明已解除屏蔽
    if (u.user_info && u.user_info.bot_blocked) {
        u.user_info.bot_blocked = false;
        delete u.user_info.bot_blocked_ts;
        await updUser(id, { user_info: u.user_info }, env);
        console.log(`Cleared bot_blocked mark for user ${id} after receiving message`);

        // 更新用户卡片显示
        try {
            if (u.topic_id && u.user_info.card_msg_id) {
                const mockTgUser = { id: id, username: u.user_info.username || "", first_name: u.user_info.name || "(未获取)", last_name: "" };
                await updateInfoCardInPlace(env, u, mockTgUser, u.user_info.join_date || (Date.now() / 1000));
            }
        } catch (e) {
            console.log("Failed to update card after bot_blocked cleared:", e.message);
        }
    }

    if (!(await passesMessageFilters(msg, u, env))) return;

    // 勿扰状态静默应答逻辑
    if (await getBool('busy_mode', env)) {
        const now = Date.now();
        if (now - (u.user_info.last_busy_reply || 0) > 300000) {
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "🌙 " + await getCfg('busy_msg', env) });
            await updUser(id, { user_info: { ...u.user_info, last_busy_reply: now } }, env);
        }
    }

    // 关键词自动回复钩子
    if (text) {
        const rules = await getJsonCfg('keyword_responses', env);
        const match = (Array.isArray(rules) ? rules : []).find(r => safeRegexTest(r?.keywords, text));
        if (match) return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "自动回复：\n" + match.response });
    }

    // 所有前置校验通过，放行进入转发链路
    await relayToTopic(msg, u, env);
}

async function acquireTopicLock(env, uid) {
    const now = Date.now();
    const staleBefore = now - TOPIC_LOCK_TIMEOUT_MS;
    const result = await env.TG_BOT_DB.prepare(`
        UPDATE users
        SET topic_creating = 1, topic_lock_at = ?, updated_at = ?
        WHERE user_id = ?
          AND (topic_id IS NULL OR topic_id = '')
          AND (topic_creating = 0 OR topic_creating IS NULL OR topic_lock_at IS NULL OR topic_lock_at < ?)
    `).bind(now, Math.floor(now / 1000), uid, staleBefore).run();
    return Number(result.meta?.changes || 0) === 1;
}

async function releaseTopicLock(env, uid) {
    await sql(env, "UPDATE users SET topic_creating = 0, topic_lock_at = NULL, updated_at = ? WHERE user_id = ?", [Math.floor(Date.now() / 1000), uid]);
}

async function waitForExistingTopic(env, uid) {
    for (let i = 0; i < 6; i++) {
        await sleep(1000);
        const fresh = await getUser(uid, env);
        if (fresh.topic_id) return fresh.topic_id;
        if (!fresh.topic_creating) return null;
    }
    return null;
}

async function acquireCardLock(env, uid, tid) {
    const now = Date.now();
    const result = await env.TG_BOT_DB.prepare(`
        UPDATE users
        SET card_creating = 1, card_lock_at = ?
        WHERE user_id = ? AND topic_id = ?
          AND (card_creating = 0 OR card_creating IS NULL OR card_lock_at IS NULL OR card_lock_at < ?)
    `).bind(now, uid, tid, now - CARD_LOCK_TIMEOUT_MS).run();
    return Number(result.meta?.changes || 0) === 1 ? now : null;
}

async function acquireCardLockAndUser(env, uid, tid) {
    const now = Date.now();
    const row = await env.TG_BOT_DB.prepare(`
        UPDATE users
        SET card_creating = 1, card_lock_at = ?
        WHERE user_id = ? AND topic_id = ?
          AND (card_creating = 0 OR card_creating IS NULL OR card_lock_at IS NULL OR card_lock_at < ?)
        RETURNING *
    `).bind(now, uid, tid, now - CARD_LOCK_TIMEOUT_MS).first();
    return row ? { lockAt: now, user: hydrateUser(row) } : null;
}

async function releaseCardLock(env, uid, lockAt) {
    // 只释放自己取得的锁，过期请求不能释放后续请求的锁。
    await env.TG_BOT_DB.prepare(`UPDATE users SET card_creating = 0, card_lock_at = NULL
        WHERE user_id = ? AND card_lock_at = ?`).bind(uid, lockAt).run();
}

// --- 核心：消息转发与话题流控引擎 ---
async function relayToTopic(msg, u, env, queued = false, skipCardRefresh = false) {
    const uMeta = getUMeta(msg.from, u, msg.date), uid = u.user_id;
    let tid = u.topic_id;
    let prefetchedPhoto;
    let createdTopicCardLock = null;
    let createdTopicCard = null;

    // 1. 已有话题时动态检测并同步用户基础标识信息变更
    if (tid && (u.user_info.name !== uMeta.name || u.user_info.username !== uMeta.username)) {
        await syncTopicProfile(u, msg.from, env);
    }

    // 2. 线程池资源申请：建立独立话题
    if (!tid) {
        if (CACHE.user_locks[uid]) {
            tid = await waitForExistingTopic(env, uid);
            if (!tid) {
                if (queued) throw new Error("用户话题正在创建");
                return api(env.BOT_TOKEN, "sendMessage", { chat_id: uid, text: "系统忙，请稍后再试" });
            }
        }
    }

    if (!tid) {
        CACHE.user_locks[uid] = true;
        let locked = false;
        try {
            locked = await acquireTopicLock(env, uid);
            if (!locked) {
                const freshU = await getUser(uid, env);
                tid = freshU.topic_id || await waitForExistingTopic(env, uid);
                if (!tid) {
                    if (queued) throw new Error("用户话题正在创建");
                    return api(env.BOT_TOKEN, "sendMessage", { chat_id: uid, text: "系统忙，请稍后再试" });
                }
            }

            if (!tid) {
                const [t, photo] = await Promise.all([
                    api(env.BOT_TOKEN, "createForumTopic", { chat_id: env.ADMIN_GROUP_ID, name: uMeta.topicName }),
                    fetchUserProfilePhoto(env, uid)
                ]);
                prefetchedPhoto = photo;
                tid = t.message_thread_id.toString();
                u.topic_id = tid;
                u.user_info.name = uMeta.name;
                u.user_info.username = uMeta.username;
                u.user_info.card_msg_id = null;
                u.user_info.topic_name = uMeta.topicName;
                createdTopicCardLock = Date.now();
                const joinDate = u.user_info.join_date || msg.date || (Date.now() / 1000);
                const [saveTopicRes, sendCardRes] = await Promise.allSettled([
                    updUser(uid, {
                        topic_id: tid, topic_creating: false, topic_lock_at: null,
                        card_creating: true, card_lock_at: createdTopicCardLock,
                        user_info: u.user_info,
                        card_info: { card_msg_id: null, card_type: null, card_photo_id: null, dummy_msg_id: null }
                    }, env),
                    sendInfoCardToTopic(env, u, msg.from, tid, joinDate, prefetchedPhoto)
                ]);
                if (saveTopicRes.status === 'rejected') throw saveTopicRes.reason;
                if (sendCardRes.status === 'rejected' || !sendCardRes.value) {
                    await releaseCardLock(env, uid, createdTopicCardLock).catch(() => {});
                    createdTopicCardLock = null;
                    if (sendCardRes.status === 'rejected') throw sendCardRes.reason;
                    throw new Error("资料卡创建失败");
                }
                createdTopicCard = { cardId: sendCardRes.value, joinDate };
            }
        } catch (e) {
            console.error("Topic Creation Failed:", e);
            if (locked) await releaseTopicLock(env, uid).catch(() => {});
            if (queued) throw e;
            return api(env.BOT_TOKEN, "sendMessage", { chat_id: uid, text: "系统忙，请稍后再试" });
        } finally {
            delete CACHE.user_locks[uid];
        }
    }

    try {
        // 资料卡片必须先落到话题里，后续用户消息才不会把卡片顶到下面。
        let pinTask = null;
        let cardTask = null;
        if (createdTopicCard !== null) {
            const { cardId, joinDate } = createdTopicCard;
            const lockToClear = createdTopicCardLock;
            u.user_info.card_msg_id = cardId;
            u.user_info.join_date = joinDate;
            createdTopicCardLock = null;
            pinTask = updUser(uid, {
                card_creating: false, card_lock_at: null,
                card_info: { card_msg_id: cardId, card_type: u.user_info.card_type, card_photo_id: u.user_info.card_photo_id ?? null, join_date: joinDate }
            }, env).then(
                () => api(env.BOT_TOKEN, "pinChatMessage", {
                    chat_id: env.ADMIN_GROUP_ID, message_id: cardId, message_thread_id: tid
                }).catch(() => {}),
                async err => {
                    if (lockToClear !== null) await releaseCardLock(env, uid, lockToClear).catch(() => {});
                    throw err;
                }
            );
        } else if (!(queued && skipCardRefresh && u.user_info?.card_msg_id)) {
            if (!queued && u.user_info?.card_msg_id) {
                // 已有卡片时与消息转发并行刷新，消除串行等待。
                cardTask = ensureInfoCardBeforeRelay(env, u, msg.from, tid, msg.date);
            } else {
                await ensureInfoCardBeforeRelay(env, u, msg.from, tid, msg.date);
            }
        }

        let forwardedMsg;
        const rawText = msg.text || "";
        let topicReplyToMsgId = undefined;
        if (msg.reply_to_message) {
            const ref = await sql(env, "SELECT topic_message_id FROM messages WHERE user_id=? AND message_id=?", [uid, msg.reply_to_message.message_id.toString()], 'first');
            if (ref?.topic_message_id) {
                topicReplyToMsgId = parseInt(ref.topic_message_id);
                console.log(`Found reply mapping: user_msg=${msg.reply_to_message.message_id} -> topic_msg=${topicReplyToMsgId}`);
            } else {
                console.log(`No reply mapping found for user_msg=${msg.reply_to_message.message_id}`);
            }
        }

        const forwardMessage = async () => {
            // 特殊引用语法降级渲染支持
            if (rawText && (rawText.startsWith('>') || rawText.startsWith('》') || rawText.startsWith('&gt;'))) {
                let cleanText = rawText.replace(/^[>》]\s?/, '').replace(/^&gt;\s?/, '');
                cleanText = escape(cleanText);

                const customHtml = `<blockquote>${cleanText}</blockquote>`;

                return api(env.BOT_TOKEN, "sendMessage", {
                    chat_id: env.ADMIN_GROUP_ID,
                    message_thread_id: tid,
                    text: customHtml,
                    parse_mode: "HTML",
                    reply_to_message_id: topicReplyToMsgId
                }, 0, !queued);
            }
            if (queued) {
                return deliverAdminMessageToUser(msg, env.ADMIN_GROUP_ID, topicReplyToMsgId, env, tid);
            }
            // 标准转发处理：统一使用 copyMessage 以支持引用关系
            try {
                const copyParams = {
                    chat_id: env.ADMIN_GROUP_ID,
                    from_chat_id: uid,
                    message_id: msg.message_id,
                    message_thread_id: tid
                };
                if (topicReplyToMsgId) {
                    copyParams.reply_to_message_id = topicReplyToMsgId;
                }
                return await api(env.BOT_TOKEN, "copyMessage", copyParams);
            } catch(fwdErr) {
                console.log("copyMessage failed, trying forwardMessage:", fwdErr.message);
                // forwardMessage 不支持 reply_to_message_id，只能作为备选
                return api(env.BOT_TOKEN, "forwardMessage", {
                    chat_id: env.ADMIN_GROUP_ID,
                    from_chat_id: uid,
                    message_id: msg.message_id,
                    message_thread_id: tid
                });
            }
        };

        try {
            if (cardTask) {
                [forwardedMsg] = await Promise.all([forwardMessage(), cardTask]);
            } else {
                forwardedMsg = await forwardMessage();
            }
        } finally {
            if (pinTask) await pinTask;
        }

        // ---------------------------------------------------------------------
        // * 修改点：注释/移除了面向用户的 “✅ 已送达” 反馈回执 API 调用。
        // 此动作去除了多余的底层 fetch() 开销。
        // 原逻辑: api(env.BOT_TOKEN, "sendMessage", { chat_id: uid, text: "✅ 已送达", ... }).catch(()=>{});
        // ---------------------------------------------------------------------

        if (queued && !forwardedMsg?.message_id) throw new Error("排队消息未确认转发");

        // 构建映射关联池与下游备份并发落盘
        const postTasks = [];
        if (forwardedMsg && forwardedMsg.message_id) {
            const storeText = msg.text || msg.caption || "[Media]";
            const query = "INSERT OR REPLACE INTO messages (user_id, message_id, text, date, topic_message_id) VALUES (?,?,?,?,?)";
            const values = [uid, msg.message_id.toString(), storeText, queued ? Math.floor(Date.now() / 1000) : msg.date,
                forwardedMsg.message_id.toString()];
            if (queued) {
                postTasks.push(env.TG_BOT_DB.batch([
                    env.TG_BOT_DB.prepare(query).bind(...values),
                    env.TG_BOT_DB.prepare("DELETE FROM admission_queue WHERE user_id=? AND message_id=?").bind(uid, msg.message_id)
                ]));
            } else {
                postTasks.push(sql(env, query, values));
            }
        }

        // 下游归档链路：数据备份
        postTasks.push(handleBackup(msg, uMeta, env));
        await Promise.all(postTasks);

    } catch (e) {
        console.error("Relay Failed:", e);
        if (queued && !isTopicMissing(e)) throw e;
        if (isTopicMissing(e)) {
            await updUser(uid, { topic_id: null, topic_creating: false, topic_lock_at: null, card_creating: false, card_lock_at: null }, env); u.topic_id = null; if (queued) throw e;
            return relayToTopic(msg, u, env);
        } else {
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: uid, text: "❌ 发送失败，系统异常" });
        }
    }
}

async function ensureInfoCardBeforeRelay(env, u, tgUser, tid, date, { upgradeLegacyPhoto = false } = {}) {
    let lockAt = null;
    let fresh = null;
    for (let i = 0; i < 13; i++) {
        const locked = await acquireCardLockAndUser(env, u.user_id, tid);
        if (locked !== null) {
            lockAt = locked.lockAt;
            fresh = locked.user;
            break;
        }
        if (i < 12) await sleep(500);
    }
    if (lockAt === null) throw new Error("资料卡正在更新或话题已变更，请稍后再试");

    try {
        // 锁通过 RETURNING 一次性取回最新用户行；所有入口共享同一生命周期。
        if (String(fresh.topic_id) !== String(tid)) throw new Error("资料卡话题已变更");
        Object.assign(u, fresh);
        const profile = tgUser || {
            id: u.user_id, username: u.user_info.username || "",
            first_name: u.user_info.name || "(未获取)", last_name: ""
        };
        let oldCardToDelete = null;
        let updated;
        if (upgradeLegacyPhoto && u.user_info.card_msg_id && u.user_info.card_type === 'photo') {
            oldCardToDelete = u.user_info.card_msg_id;
            updated = false;
        } else {
            updated = await updateInfoCardInPlace(env, u, profile, date);
            if (updated === null) return null;
            if (updated && upgradeLegacyPhoto && u.user_info.card_type === 'photo') {
                oldCardToDelete = u.user_info.card_msg_id;
                updated = false;
            }
        }
        if (!updated) {
            const joinDate = u.user_info.join_date || date || (Date.now() / 1000);
            const cardId = await sendInfoCardToTopic(env, u, profile, tid, joinDate);
            if (!cardId) throw new Error("资料卡创建失败");
            await updUser(u.user_id, { card_info: { card_msg_id: cardId, card_type: u.user_info.card_type, card_photo_id: u.user_info.card_photo_id ?? null, join_date: joinDate } }, env);
            u.user_info.card_msg_id = cardId;
            u.user_info.join_date = joinDate;
            // 先保存 ID 再置顶，避免置顶耗时或失败扩大重复创建窗口。
            await api(env.BOT_TOKEN, "pinChatMessage", {
                chat_id: env.ADMIN_GROUP_ID, message_id: cardId, message_thread_id: tid
            }).catch(() => {});
            if (oldCardToDelete && oldCardToDelete !== cardId) {
                await api(env.BOT_TOKEN, "deleteMessage", {
                    chat_id: env.ADMIN_GROUP_ID, message_id: oldCardToDelete
                }).catch(() => {});
            }
        }
        if (u.user_info.dummy_msg_id) {
            await api(env.BOT_TOKEN, "deleteMessage", {
                chat_id: env.ADMIN_GROUP_ID, message_id: u.user_info.dummy_msg_id
            }).catch(() => {});
            await updUser(u.user_id, { card_info: { dummy_msg_id: null } }, env);
            delete u.user_info.dummy_msg_id;
        }
        return u.user_info.card_msg_id;
    } finally {
        await releaseCardLock(env, u.user_id, lockAt);
    }
}

function isButtonUserPrivacyError(error) {
    return /button_user_privacy_restricted/i.test(String(error?.message || ""));
}

async function callCardApiWithButtonFallback(env, method, body, id, blk, username, muted, retryAmbiguous = true) {
    try {
        return await api(env.BOT_TOKEN, method, {
            ...body,
            reply_markup: getBtns(id, blk, username, muted, true)
        }, 0, retryAmbiguous);
    } catch (error) {
        if (!username && isButtonUserPrivacyError(error)) {
            return api(env.BOT_TOKEN, method, {
                ...body,
                reply_markup: getBtns(id, blk, username, muted, false)
            }, 0, retryAmbiguous);
        }
        throw error;
    }
}

function buildInfoCardRichMessage(meta, photoFileId = null) {
    const items = [
        ["👤 ", rtUrl(`tg://user?id=${meta.userId}`, rtBold(meta.name))],
        ["🏷️ ", meta.username ? rtCode(`@${meta.username}`) : "未设公开ID"],
        ["🆔 ", rtCode(meta.userId)]
    ];
    if (meta.note) items.push(["📝 备注：", meta.note]);
    if (meta.isBlocked) items.push(["🚫 管理员屏蔽：", "是"]);
    if (meta.botBlockedTime) items.push(["⛔ 用户屏蔽Bot：", `是 (${meta.botBlockedTime})`]);
    items.push(["🕒 ", rtCode(meta.timeStr)]);
    const blocks = [];
    if (photoFileId) blocks.push(blkPhoto(photoFileId));
    blocks.push(blkHeading("🪪 用户身份卡片", 4), blkDivider(), blkList(items));
    return { blocks, skip_entity_detection: true };
}

async function updateInfoCardInPlace(env, u, tgUser, date) {
    if (!u?.user_info?.card_msg_id) return false;
    const meta = getUMeta(tgUser, u, date || u.user_info.join_date || (Date.now() / 1000));
    const knownType = u.user_info.card_type;
    const types = knownType === 'rich' || knownType === 'text'
        ? ['rich']
        : knownType === 'photo'
            ? ['photo']
            : ['photo', 'rich'];
    const errors = [];
    for (const type of types) {
        try {
            if (type === 'rich') {
                const photoId = u.user_info.card_photo_id || null;
                try {
                    await callCardApiWithButtonFallback(
                        env,
                        "editMessageText",
                        {
                            chat_id: env.ADMIN_GROUP_ID,
                            message_id: u.user_info.card_msg_id,
                            rich_message: buildInfoCardRichMessage(meta, photoId)
                        },
                        u.user_id, u.is_blocked, meta.username, u.is_muted
                    );
                } catch (error) {
                    if (photoId && isMediaRichError(error)) {
                        await callCardApiWithButtonFallback(
                            env,
                            "editMessageText",
                            {
                                chat_id: env.ADMIN_GROUP_ID,
                                message_id: u.user_info.card_msg_id,
                                rich_message: buildInfoCardRichMessage(meta, null)
                            },
                            u.user_id, u.is_blocked, meta.username, u.is_muted
                        );
                        await updUser(u.user_id, { card_info: { card_photo_id: null } }, env);
                        u.user_info.card_photo_id = null;
                    } else {
                        throw error;
                    }
                }
            } else {
                await callCardApiWithButtonFallback(
                    env,
                    "editMessageCaption",
                    {
                        chat_id: env.ADMIN_GROUP_ID,
                        message_id: u.user_info.card_msg_id,
                        parse_mode: "HTML",
                        caption: meta.card
                    },
                    u.user_id, u.is_blocked, meta.username, u.is_muted
                );
            }
        } catch (error) {
            if (!isMessageNotModified(error)) {
                errors.push(error);
                continue;
            }
        }
        // 旧卡首次成功编辑后记住类型，后续不再试错调用。
        if (knownType !== type) {
            await updUser(u.user_id, { card_info: { card_type: type } }, env);
            u.user_info.card_type = type;
        }
        return true;
    }
    if (errors.every(isMessageMissing)) return false;
    console.log("Update info card in place failed:", errors.at(-1)?.message);
    return null;
}

async function fetchUserProfilePhoto(env, uid) {
    try {
        const photos = await api(env.BOT_TOKEN, "getUserProfilePhotos", { user_id: uid, limit: 1 });
        if (photos && photos.photos && photos.photos.length > 0) {
            return photos.photos[0][photos.photos[0].length - 1].file_id;
        }
    } catch (e) {}
    return null;
}

// --- 核心：发送用户信息复合卡片 ---
async function sendInfoCardToTopic(env, u, tgUser, tid, date, prefetchedPhoto = undefined) {
    const meta = getUMeta(tgUser, u, date || (Date.now()/1000));
    // Telegram 发消息没有幂等键：超时/断网/5xx 时可能已发送，不盲目重试建卡。
    const sendCard = async (photoFileId) => {
        const result = await callCardApiWithButtonFallback(
            env,
            "sendRichMessage",
            {
                chat_id: env.ADMIN_GROUP_ID,
                message_thread_id: tid,
                rich_message: buildInfoCardRichMessage(meta, photoFileId)
            },
            u.user_id, u.is_blocked, meta.username, u.is_muted, false
        );
        u.user_info.card_type = 'rich';
        u.user_info.card_photo_id = photoFileId || null;
        return result;
    };
    // 1. [容错防护] 非阻塞尝试获取目标用户头像
    const bestPhoto = prefetchedPhoto !== undefined ? prefetchedPhoto : await fetchUserProfilePhoto(env, u.user_id);

    try {
        let cardMsg;
        if (bestPhoto) {
            try {
                cardMsg = await sendCard(bestPhoto);
            } catch (err) {
                if (isMediaRichError(err)) {
                    cardMsg = await sendCard(null);
                } else {
                    throw err;
                }
            }
        } else {
            cardMsg = await sendCard(null);
        }
        return cardMsg.message_id;
    } catch (e) {
        console.error("Send Info Card Failed:", e);
        if (e.message && (e.message.includes("thread") || e.message.includes("not found"))) {
            throw e;
        }
        return null;
    }
}

async function rebuildInfoCard(env, uid, topicId) {
    const u = await getUser(uid, env);
    const tid = topicId || u.topic_id;
    if (!tid || String(tid) !== String(u.topic_id)) return null;
    try {
        return await ensureInfoCardBeforeRelay(env, u, null, tid, undefined, { upgradeLegacyPhoto: true });
    } catch (error) {
        console.error("Refresh info card failed:", error);
        return null;
    }
}

async function refreshCardMarkup(env, uid) {
    const u = await getUser(uid, env);
    if (!u.user_info.card_msg_id) return;
    await callCardApiWithButtonFallback(
        env, "editMessageReplyMarkup",
        { chat_id: env.ADMIN_GROUP_ID, message_id: u.user_info.card_msg_id },
        uid, u.is_blocked, u.user_info.username, u.is_muted
    ).catch((error) => {
        if (!isMessageNotModified(error)) console.log("Refresh card markup failed:", error.message);
    });
}

async function setUserBlocked(env, uid, isBlocked) {
    const u = await getUser(uid, env);
    if (!isBlocked && u.user_info.bot_blocked) {
        u.user_info.bot_blocked = false;
        delete u.user_info.bot_blocked_ts;
    }
    await updUser(uid, { is_blocked: isBlocked, block_count: 0, user_info: u.user_info }, env);
    await refreshCardMarkup(env, uid);
}

// --- 5. 通用/黑名单 (管理黑名单控制域) ---
async function manageBlacklist(env, u, tgUser, isBlocking) {
    let bid = await getCfg('blocked_topic_id', env);
    if (!bid && isBlocking) {
        try {
            const t = await api(env.BOT_TOKEN, "createForumTopic", { chat_id: env.ADMIN_GROUP_ID, name: "🚫 黑名单" });
            bid = t.message_thread_id.toString();
            await setCfg('blocked_topic_id', bid, env);
        } catch { return; }
    }
    if (!bid) return;
    if (isBlocking) {
        const meta = getUMeta(tgUser, u, Date.now()/1000);
        const msg = await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: env.ADMIN_GROUP_ID, message_thread_id: bid, text: `<b>🚫 用户已屏蔽</b>\n${meta.card}`, parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "✅ 解除屏蔽", callback_data: `unblock:${u.user_id}` }]] }
        });
        await updUser(u.user_id, { user_info: { ...u.user_info, blacklist_msg_id: msg.message_id } }, env);
    } else {
        if (u.user_info.blacklist_msg_id) {
            try { await api(env.BOT_TOKEN, "deleteMessage", { chat_id: env.ADMIN_GROUP_ID, message_id: u.user_info.blacklist_msg_id }); } catch (e) { if(e.message && e.message.includes("thread")) await setCfg('blocked_topic_id', "", env); }
            await updUser(u.user_id, { user_info: { ...u.user_info, blacklist_msg_id: null } }, env);
        }
    }
}

// 下游归档链路：异步数据备份到冷频道
async function handleBackup(msg, meta, env) {
    const bid = await getCfg('backup_group_id', env);
    if (!bid) return;
    try {
        const header = `<b>📨 备份</b> ${escape(meta.name)} (${escape(meta.userId)})`;
        if (msg.text) await api(env.BOT_TOKEN, "sendMessage", { chat_id: bid, text: header + "\n" + escape(msg.text), parse_mode: "HTML" });
        else {
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: bid, text: header, parse_mode: "HTML" });
            await api(env.BOT_TOKEN, "copyMessage", { chat_id: bid, from_chat_id: msg.chat.id, message_id: msg.message_id });
        }
    } catch (e) { console.warn("Backup failed:", e?.message || e); }
}

// --- 6. 管理员功能模块 (双向交互枢纽) ---
const withReplyTarget = (replyToMsgId) => {
    const id = parseInt(replyToMsgId);
    return Number.isFinite(id) ? { reply_to_message_id: id } : {};
};

const isReplyTargetError = (e) => {
    const msg = (e?.message || "").toLowerCase();
    const mentionsReply = msg.includes("reply") || msg.includes("replied");
    return mentionsReply && (msg.includes("not found") || msg.includes("invalid"));
};

const isEntityPayloadError = (e) => {
    const msg = (e?.message || "").toLowerCase();
    return msg.includes("entity") || msg.includes("entities") || msg.includes("parse");
};

const withoutReplyTarget = (body) => {
    const next = { ...body };
    delete next.reply_to_message_id;
    return next;
};

const withoutEntityPayload = (body) => {
    const next = { ...body };
    delete next.entities;
    delete next.caption_entities;
    return next;
};

async function apiWithDeliveryFallback(env, method, body, retryAmbiguous = true) {
    try {
        return await api(env.BOT_TOKEN, method, body, 0, retryAmbiguous);
    } catch (firstErr) {
        const candidates = [];
        const hasReplyTarget = body.reply_to_message_id !== undefined;
        const hasEntityPayload = body.entities || body.caption_entities;

        if (hasReplyTarget && isReplyTargetError(firstErr)) {
            candidates.push({ body: withoutReplyTarget(body), reason: "reply target missing" });
            if (hasEntityPayload) candidates.push({ body: withoutEntityPayload(withoutReplyTarget(body)), reason: "reply target missing + entity fallback" });
        }
        if (hasEntityPayload && isEntityPayloadError(firstErr)) {
            candidates.push({ body: withoutEntityPayload(body), reason: "entity fallback" });
            if (hasReplyTarget) candidates.push({ body: withoutReplyTarget(withoutEntityPayload(body)), reason: "entity fallback + reply target removed" });
        }

        let lastErr = firstErr;
        for (const candidate of candidates) {
            try {
                console.warn(`Delivery fallback [${method}]: ${candidate.reason}`);
                return await api(env.BOT_TOKEN, method, candidate.body, 0, retryAmbiguous);
            } catch (candidateErr) {
                lastErr = candidateErr;
            }
        }
        throw lastErr;
    }
}

async function deliverAdminMessageToUser(msg, uid, replyToMsgId, env, threadId) {
    const reply = withReplyTarget(replyToMsgId);
    const base = { chat_id: uid, ...reply, ...(threadId && { message_thread_id: threadId }) };

    const send = (method, body) => apiWithDeliveryFallback(env, method, body, !threadId);

    if (msg.text) {
        const body = { ...base, text: msg.text };
        if (msg.entities) body.entities = msg.entities;
        return send("sendMessage", body);
    }

    if (msg.photo) {
        const body = { ...base, photo: msg.photo[msg.photo.length - 1].file_id };
        if (msg.caption) body.caption = msg.caption;
        if (msg.caption_entities) body.caption_entities = msg.caption_entities;
        return send("sendPhoto", body);
    }

    const mediaMap = [
        ["animation", "sendAnimation", "animation"],
        ["video", "sendVideo", "video"],
        ["document", "sendDocument", "document"],
        ["audio", "sendAudio", "audio"],
        ["voice", "sendVoice", "voice"],
        ["video_note", "sendVideoNote", "video_note"],
        ["sticker", "sendSticker", "sticker"]
    ];

    for (const [field, method, param] of mediaMap) {
        if (!msg[field]) continue;
        const body = { ...base, [param]: msg[field].file_id };
        if (msg.caption) body.caption = msg.caption;
        if (msg.caption_entities) body.caption_entities = msg.caption_entities;
        return send(method, body);
    }

    if (msg.location) {
        return send("sendLocation", {
            ...base,
            latitude: msg.location.latitude,
            longitude: msg.location.longitude
        });
    }

    if (msg.contact) {
        return send("sendContact", {
            ...base,
            phone_number: msg.contact.phone_number,
            first_name: msg.contact.first_name,
            last_name: msg.contact.last_name || ""
        });
    }

    return send("copyMessage", {
        ...base,
        from_chat_id: msg.chat.id,
        message_id: msg.message_id
    });
}

async function handleAdminReply(msg, env) {
    if (!msg.message_thread_id || msg.from.is_bot || !(await isAuthAdmin(msg.from.id, env))) return;

    const topicIdStr = msg.message_thread_id.toString();
    const db = env.TG_BOT_DB;
    const queries = [
        db.prepare("SELECT value FROM config WHERE key=?").bind(`admin_state:${msg.from.id}`),
        db.prepare("SELECT * FROM users WHERE topic_id = ?").bind(topicIdStr)
    ];
    if (msg.reply_to_message) {
        queries.push(db.prepare("SELECT message_id FROM messages WHERE topic_message_id = ?")
            .bind(msg.reply_to_message.message_id.toString()));
    }
    const batchResults = await db.batch(queries);
    const stateStr = batchResults[0]?.results?.[0]?.value || "";
    if (stateStr) {
        const state = safeParse(stateStr);
        if (state.action === 'input_note') {
            const targetUid = state.target;
            const u = await getUser(targetUid, env);
            if (msg.text === '/clear' || msg.text === '清除') delete u.user_info.note;
            else u.user_info.note = msg.text;
            const mockTgUser = { id: targetUid, username: u.user_info.username || "", first_name: u.user_info.name || "(未获取)", last_name: "" };
            await Promise.all([
                u.topic_id && u.user_info.card_msg_id ? updateInfoCardInPlace(env, u, mockTgUser, u.user_info.join_date) : null,
                updUser(targetUid, { user_info: u.user_info }, env),
                deleteCfg(`admin_state:${msg.from.id}`, env),
                api(env.BOT_TOKEN, "sendMessage", { chat_id: msg.chat.id, message_thread_id: msg.message_thread_id, text: `✅ 备注已更新` })
            ]);
            return;
        }
    }

    const userRow = batchResults[1]?.results?.[0];
    if (!userRow?.user_id) {
        console.error(`Admin reply failed: No user found for topic_id=${topicIdStr}`);
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: `❌ 系统错误：未找到关联的用户（topic_id=${topicIdStr}）`
        });
    }

    const u = hydrateUser(userRow);
    const uid = u.user_id;
    if (u.is_blocked) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: msg.chat.id,
            message_thread_id: msg.message_thread_id,
            text: `❌ 该用户已被屏蔽，无法发送消息`
        });
    }

    const replyToMsgId = batchResults[2]?.results?.[0]?.message_id;

    try {
        const sent = await deliverAdminMessageToUser(msg, uid, replyToMsgId, env);
        if (sent && sent.message_id) {
            const storeText = msg.text || msg.caption || "[Admin Message]";
            await sql(env, "INSERT OR REPLACE INTO messages (user_id, message_id, text, date, topic_message_id) VALUES (?,?,?,?,?)",
                [uid, sent.message_id.toString(), storeText, msg.date || Math.floor(Date.now() / 1000), msg.message_id.toString()]);
        }
        // 此处为管理员端给用户下发消息的主逻辑。根据之前的版本，管理员侧发送成功后的回执代码也已经去除
    } catch (e) {
        console.error("Admin Delivery Failed:", e);

        // 检测用户是否屏蔽了 Bot
        const isBlocked = e.message && e.message.includes("bot was blocked by the user");

        if (isBlocked) {
            // 自动标记用户为屏蔽状态
            try {
                if (!u.user_info.bot_blocked) {
                    u.user_info.bot_blocked = true;
                    u.user_info.bot_blocked_ts = Date.now();
                    const mockTgUser = { id: uid, username: u.user_info.username || "", first_name: u.user_info.name || "(未获取)", last_name: "" };
                    await Promise.all([
                        updUser(uid, { user_info: u.user_info }, env),
                        u.topic_id && u.user_info.card_msg_id ? updateInfoCardInPlace(env, u, mockTgUser, u.user_info.join_date) : null
                    ]);
                }
            } catch (markErr) {
                console.error("Failed to mark user as bot_blocked:", markErr);
            }

            await api(env.BOT_TOKEN, "sendMessage", {
                chat_id: msg.chat.id,
                message_thread_id: msg.message_thread_id,
                text: `⚠️ <b>用户已屏蔽 Bot</b>\n\n该用户已在 Telegram 中屏蔽了本机器人，无法接收消息。\n\n请通过其他方式联系用户，让其：\n1️⃣ 打开与机器人的聊天\n2️⃣ 解除屏蔽\n3️⃣ 重新发送 /start`,
                parse_mode: "HTML"
            });
        } else {
            await api(env.BOT_TOKEN, "sendMessage", {
                chat_id: msg.chat.id,
                message_thread_id: msg.message_thread_id,
                text: `❌ 内部投递失败：${e.message || "Unknown error"}\n\n调试信息：\n用户ID: ${uid}\n话题ID: ${topicIdStr}`
            });
        }
    }
}

async function handleEdit(msg, env, { trusted, approvalRequired }, preloadedUser = null) {
    const u = preloadedUser || await getUser(msg.from.id.toString(), env);
    if (u.is_blocked || u.is_muted) return;
    if (approvalRequired && !trusted && (u.admission_state === 'pending' || hasAdmission(u))) {
        const updated = await env.TG_BOT_DB.prepare(`
            UPDATE admission_queue SET payload=? WHERE user_id=? AND message_id=? AND failed_at IS NULL
        `).bind(JSON.stringify(msg), u.user_id, msg.message_id).run();
        if (updated.meta.changes || u.admission_state === 'pending') return;
    }
    if (!u.topic_id) return;
    if (!trusted && !(approvalRequired ? hasAdmission(u) : u.user_state === 'verified')) return;

    const messageId = String(msg.message_id);
    const old = await sql(env, "SELECT text, topic_message_id FROM messages WHERE user_id=? AND message_id=?", [u.user_id, messageId], 'first');
    if (!old?.topic_message_id || !(await passesMessageFilters(msg, u, env))) return;
    const newTxt = msg.text || msg.caption || "[非文本]";

    const logText = `✏️ 消息修改\n前: ${escape(old?.text||"?")}\n后: ${escape(newTxt)}`;

    await api(env.BOT_TOKEN, "sendMessage", {
        chat_id: env.ADMIN_GROUP_ID,
        message_thread_id: u.topic_id,
        text: logText,
        parse_mode: "HTML"
    });

    await sql(env, "UPDATE messages SET text=? WHERE user_id=? AND message_id=?", [newTxt, u.user_id, messageId]);
}

// --- 7. Web验证外设接口组件 ---
async function handleVerifyPage(url, env) {
    const uid = url.searchParams.get('user_id');
    const nonce = url.searchParams.get('nonce') || "";
    const mode = await getCfg('captcha_mode', env);
    const siteKey = mode === 'recaptcha' ? env.RECAPTCHA_SITE_KEY : env.TURNSTILE_SITE_KEY;
    if (!uid || !siteKey) return new Response("Miss Config (Check Mode/Key)", { status: 400 });
    if (!/^[1-9]\d{0,19}$/.test(uid) || !/^[A-Za-z0-9_-]{0,128}$/.test(nonce)) {
        return new Response("Invalid parameters", { status: 400 });
    }
    const scriptUrl = mode === 'recaptcha' ? "https://www.google.com/recaptcha/api.js" : "https://challenges.cloudflare.com/turnstile/v0/api.js";
    const divClass = mode === 'recaptcha' ? "g-recaptcha" : "cf-turnstile";
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script src="https://telegram.org/js/telegram-web-app.js"></script><script src="${scriptUrl}" async defer></script><style>body{display:flex;justify-content:center;align-items:center;height:100vh;background:#fff;font-family:sans-serif}#c{text-align:center;padding:20px;background:#f0f0f0;border-radius:10px}</style></head><body><div id="c"><h3>🛡️ 安全验证</h3><div class="${divClass}" data-sitekey="${escapeHtmlAttr(siteKey)}" data-callback="S"></div><div id="m"></div></div><script>const tg=window.Telegram.WebApp;tg.ready();const UI_USER_ID=${safeJsonForScript(uid)};const UI_NONCE=${safeJsonForScript(nonce)};function S(t){document.getElementById('m').innerText='验证中...';fetch('/submit_token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:t,userId:UI_USER_ID,nonce:UI_NONCE,initData:tg.initData||''})}).then(r=>r.json()).then(d=>{if(d.success){document.getElementById('m').innerText='✅';setTimeout(()=>{tg.close();window.close();},1000)}else{document.getElementById('m').innerText='❌'}}).catch(e=>{document.getElementById('m').innerText='Error'})}</script></body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

async function handleTokenSubmit(req, env) {
    try {
        const { rateLimits } = await getContactPolicy(env);
        const ip = req.headers.get('CF-Connecting-IP');
        if (rateLimits && ip && !(await withinRateLimit(env, `verify:ip:${ip}`, await verificationRate('verify_ip_per_minute', env)))) {
            return new Response(JSON.stringify({ success: false }), { status: 429, headers: { 'Retry-After': '60' } });
        }
        const { token, userId, nonce, initData } = await req.json();
        const parsed = await verifyTelegramInitData(initData || "", env.BOT_TOKEN, 600);
        const verifiedUserId = parsed?.userId?.toString();
        if (!verifiedUserId) throw new Error("Invalid Telegram initData");
        if (rateLimits && !(await withinRateLimit(env, `verify:user:${verifiedUserId}`, await verificationRate('verify_user_per_minute', env)))) {
            return new Response(JSON.stringify({ success: false }), { status: 429, headers: { 'Retry-After': '60' } });
        }
        if (userId && userId.toString() !== verifiedUserId) throw new Error("Invalid Telegram initData");
        const user = await getUser(verifiedUserId, env);
        const isAdmin = await isAuthAdmin(verifiedUserId, env);
        if (Number(user.qa_locked_until) > Date.now()) return new Response(JSON.stringify({ success: false }), {
            status: 429, headers: { 'Retry-After': String(Math.ceil((user.qa_locked_until - Date.now()) / 1000)) }
        });
        if (user.is_blocked && !isAdmin) throw new Error("Blocked user");
        if (user.user_state !== 'pending_turnstile' || !nonce || user.user_info.verify_nonce !== nonce ||
            Date.now() - (user.user_info.verify_nonce_ts || 0) > 15 * 60 * 1000) {
            throw new Error("Invalid verification nonce");
        }
        const mode = await getCfg('captcha_mode', env);
        let success = false;
        const verifyUrl = mode === 'recaptcha' ? 'https://www.google.com/recaptcha/api/siteverify' : 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
        const params = mode === 'recaptcha' ? new URLSearchParams({ secret: env.RECAPTCHA_SECRET_KEY, response: token }) : JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token });
        const headers = mode === 'recaptcha' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' };
        const r = await fetch(verifyUrl, { method: 'POST', headers, body: params });
        const d = await r.json();
        success = d.success;
        if (!success) throw new Error("Invalid Token");

        const needsAnswer = await getBool('enable_qa_verify', env);
        const accepted = await env.TG_BOT_DB.prepare(`
            UPDATE users SET user_state=?, qa_question=NULL,
                user_info_json=json_remove(user_info_json, '$.verify_nonce', '$.verify_nonce_ts')
            WHERE user_id=? AND user_state='pending_turnstile' AND (COALESCE(is_blocked, 0)=0 OR ?=1)
                AND COALESCE(qa_locked_until, 0)<=?
                AND json_extract(user_info_json, '$.verify_nonce')=?
                AND json_extract(user_info_json, '$.verify_nonce_ts')>=?
        `).bind(needsAnswer ? 'pending_verification' : 'verified', verifiedUserId, Number(isAdmin),
            Date.now(), nonce, Date.now() - 15 * 60 * 1000).run();
        if (!accepted.meta.changes) throw new Error("Verification challenge no longer active");

        if (needsAnswer) {
            await offerQuestion(verifiedUserId, null, env);
        } else {
            await finishVerification(verifiedUserId, parsed.user, env);
        }
        return new Response(JSON.stringify({ success: true }));
    } catch (e) {
        console.error("Token Submit Failed:", e);
        return new Response(JSON.stringify({ success: false }), { status: 400 });
    }
}

function randomBelow(bound) {
    const ceiling = 0x100000000 - 0x100000000 % bound;
    const sample = new Uint32Array(1);
    do { crypto.getRandomValues(sample); } while (sample[0] >= ceiling);
    return sample[0] % bound;
}

function makeMathQuestion(maxOps) {
    let answer = 1 + randomBelow(9);
    let expression = String(answer);
    const steps = 1 + randomBelow(maxOps);
    for (let i = 0; i < steps; i++) {
        const candidates = [];
        for (let n = 1; n <= 9; n++) {
            if (answer + n <= 20) candidates.push(["+", n, answer + n]);
            if (answer >= n) candidates.push(["−", n, answer - n]);
            if (answer * n <= 20) candidates.push(["×", n, answer * n]);
            if (answer % n === 0) candidates.push(["÷", n, answer / n]);
        }
        const [operator, operand, result] = candidates[randomBelow(candidates.length)];
        expression = `${i === 0 ? expression : `(${expression})`} ${operator} ${operand}`;
        answer = result;
    }
    return { expression, answer };
}

function makeDecimalQuestion() {
    const integer = 1 + randomBelow(100);
    const tenths = 1 + randomBelow(9);
    let hundredths;
    do { hundredths = 10 + randomBelow(90); } while (hundredths === tenths * 10);
    const short = `${integer}.${tenths}`;
    const long = `${integer}.${hundredths}`;
    const operands = randomBelow(2) === 0 ? [short, long] : [long, short];
    return {
        kind: 'decimal',
        expression: operands.join(" 和 "),
        historyKey: `${short} vs ${long}`,
        answer: tenths * 10 > hundredths ? short : long
    };
}

async function chooseUnusedQuestion(id, generate, env) {
    const choices = new Map(Array.from({ length: 64 }, () => {
        const question = generate();
        return [question.historyKey || question.expression, question];
    }));
    const saved = await env.TG_BOT_DB.prepare(`
        INSERT OR IGNORE INTO qa_history (user_id, expression)
        SELECT ?, candidate.value FROM json_each(?) AS candidate
        WHERE NOT EXISTS (
            SELECT 1 FROM qa_history WHERE user_id=? AND expression=candidate.value
        )
        LIMIT 1
        RETURNING expression
    `).bind(id, JSON.stringify([...choices.keys()]), id).first();
    return saved ? choices.get(saved.expression) : null;
}

async function newAutomaticQuestion(id, maxOps, env) {
    const arithmetic = () => makeMathQuestion(maxOps);
    const generators = randomBelow(2) === 0 ? [arithmetic, makeDecimalQuestion] : [makeDecimalQuestion, arithmetic];
    for (const generate of generators) {
        const question = await chooseUnusedQuestion(id, generate, env);
        if (question) return question;
    }
    return null;
}

function sendVerificationLock(id, expiresAt, env) {
    const cd = `qa:${id}`;
    const now = Date.now();
    if ((CACHE.warn_cd[cd] || 0) + 3000 > now) return;
    CACHE.warn_cd[cd] = now;
    return api(env.BOT_TOKEN, "sendMessage", { chat_id: id,
        text: `验证暂时锁定，请在 ${Math.max(1, Math.ceil((expiresAt - now) / 1000))} 秒后重试。` });
}

async function offerQuestion(id, previousQuestion, env, wrong = false) {
    const now = Date.now();
    const current = safeParse(previousQuestion, null);
    if (current?.expiresAt > now) {
        if (!current.messageId) return;
        return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "请回复当前验证题作答。" });
    }
    const pending = JSON.stringify({ expiresAt: now + QA_TTL_MS, ticket: crypto.randomUUID() });
    const db = env.TG_BOT_DB;
    const claimed = await db.prepare(`
        UPDATE users SET qa_question=? WHERE user_id=? AND qa_question IS ?
            AND user_state='pending_verification' AND COALESCE(qa_locked_until, 0)<=?
            AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
    `).bind(pending, id, previousQuestion ?? null, now).run();
    if (!claimed.meta.changes) return;
    try {
        const automatic = (await getCfg('qa_mode', env)) === 'math';
        const content = automatic
            ? await newAutomaticQuestion(id, boundedSetting(await getCfg('qa_max_ops', env), DEFAULTS.qa_max_ops, 4), env)
            : { expression: await getCfg('verif_q', env), answer: (await getCfg('verif_a', env)).trim() };
        if (!content) {
            await db.prepare("UPDATE users SET qa_question=NULL WHERE user_id=? AND qa_question=?").bind(id, pending).run();
            return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: id, text: "暂时无法生成新题，请稍后重试或联系管理员。"
            });
        }
        const heading = wrong ? (automatic ? "❌ 答案错误，请回答新题。" : "❌ 答案错误，请重新回答。") : "❓ 安全提问";
        const questionText = content.kind === 'decimal' ? `${content.expression} 哪个大？` : `${content.expression} = ?`;
        const prompt = await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id,
            text: automatic ? `${heading}\n点开遮罩查看题目，再回复本条消息。\n<tg-spoiler>${escape(questionText)}</tg-spoiler>` :
                `${heading}\n${content.expression}`,
            parse_mode: "HTML",
            ...(automatic && { reply_markup: { force_reply: true,
                input_field_placeholder: content.kind === 'decimal' ? "请输入较大的数" : "请输入整数答案" } })
        }, 0, false);
        if (!prompt?.message_id) throw new Error("Missing verification prompt message ID");
        await db.prepare("UPDATE users SET qa_question=? WHERE user_id=? AND qa_question=?")
            .bind(JSON.stringify({ ...content, math: automatic, expiresAt: Date.now() + QA_TTL_MS, messageId: prompt.message_id }),
                id, pending).run();
    } catch (error) {
        await db.prepare("UPDATE users SET qa_question=NULL WHERE user_id=? AND qa_question=?").bind(id, pending).run();
        throw error;
    }
}

async function verifyAnswer(id, msg, user, env, rateLimits) {
    const question = safeParse(user.qa_question, null);
    const now = Date.now();
    const replyId = msg.reply_to_message?.message_id;
    if (replyId && replyId !== question?.messageId) return;
    if (question?.math && !replyId && question.expiresAt > now) return;
    if (rateLimits && !(await withinRateLimit(env, `verify:answer:${id}`, await verificationRate('verify_answer_per_minute', env)))) return;
    if (!question || question.expiresAt <= now) return offerQuestion(id, user.qa_question, env);
    if (!question.messageId) return;
    const answer = msg.text.trim();
    const correct = question.kind === 'decimal'
        ? /^[1-9]\d{0,2}\.\d{1,12}$/.test(answer) && answer.replace(/0+$/, '') === question.answer.replace(/0+$/, '')
        : question.math ? /^\d{1,3}$/.test(answer) && Number(answer) === question.answer : answer === question.answer;
    const wrongAt = safeParse(user.qa_wrong_at, []).filter(at => at > now - VERIFY_WINDOW_MS && at <= now);
    if (!correct) wrongAt.push(now);
    const lockedUntil = !correct && wrongAt.length >= QA_WRONG_LIMIT ? now + QA_LOCK_MS : 0;
    const result = await env.TG_BOT_DB.prepare(`
        UPDATE users SET user_state=?, qa_question=NULL, qa_wrong_at=?, qa_locked_until=?
        WHERE user_id=? AND user_state='pending_verification' AND qa_question=?
            AND COALESCE(is_blocked, 0)=0 AND COALESCE(is_muted, 0)=0
            AND COALESCE(qa_locked_until, 0)<=?
    `).bind(correct ? 'verified' : 'pending_verification', JSON.stringify(correct || lockedUntil ? [] : wrongAt),
        lockedUntil, id, user.qa_question, now).run();
    if (!result.meta.changes) return;
    if (correct) return finishVerification(id, msg.from, env);
    if (lockedUntil) return sendVerificationLock(id, lockedUntil, env);
    return offerQuestion(id, null, env, true);
}

async function finishVerification(id, profile, env) {
    if ((await getContactPolicy(env)).admission) return requestAdmission(id, profile, env);
    return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "✅ 验证通过！现在可以发送消息联系管理员。" });
}

// --- 8. 菜单回调调度控制室 ---
async function handleCallback(cb, env) {
    const { data, message: msg, from } = cb;
    const [act, p1, p2, p3] = data.split(':');

    if (act === 'admit') return handleAdmissionCallback(cb, env);
    if (act === 'reviewcard') return handleReviewCardCallback(cb, env);

    if (act === 'note' && p1 === 'set') {
        if (!msg || msg.chat.id.toString() !== env.ADMIN_GROUP_ID || !(await isAuthAdmin(from.id, env))) {
            return api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: "无操作权限", show_alert: true });
        }
        try {
            await setCfg(`admin_state:${from.id}`, JSON.stringify({ action: 'input_note', target: p2 }), env);
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: msg.chat.id, message_thread_id: msg.message_thread_id, text: "⌨️ 请回复备注内容 (回复 /clear 清除):" });
            return api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: "请直接回复备注内容" });
        } catch (e) {
            console.error("Set Note State Failed:", e);
            await deleteCfg(`admin_state:${from.id}`, env).catch(() => {});
            return api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: "操作失败，请重试", show_alert: true });
        }
    }

    if (act === 'config') {
        if (!(await isPrimaryAdmin(from.id, env))) return api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: "无操作权限", show_alert: true });

        if (p1 === 'rotate_mode') {
            const [currentMode, isEnabled] = await Promise.all([
                getCfg('captcha_mode', env),
                getBool('enable_verify', env),
                clearAdmissionDraft(from.id, env)
            ]);
            let nextMode = 'turnstile'; let nextEnable = 'true'; let toast = "已切换: Cloudflare";
            if (isEnabled) {
                if (currentMode === 'turnstile') { nextMode = 'recaptcha'; toast = "已切换: Google Recaptcha"; }
                else { nextEnable = 'false'; nextMode = currentMode; toast = "验证码功能已关闭"; }
            } else { nextMode = 'turnstile'; nextEnable = 'true'; toast = "已切换: Cloudflare"; }
            await Promise.all([setCfg('captcha_mode', nextMode, env), setCfg('enable_verify', nextEnable, env)]);
            return Promise.all([
                api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: toast }),
                handleAdminConfig(msg.chat.id, msg.message_id, 'menu', 'base', null, env)
            ]);
        }
        return Promise.all([
            api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id }),
            clearAdmissionDraft(from.id, env),
            handleAdminConfig(msg.chat.id, msg.message_id, p1, p2, p3, env)
        ]);
    }

    if (msg && msg.chat.id.toString() === env.ADMIN_GROUP_ID) {
        if (!(await isAuthAdmin(from.id, env))) {
            return api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text: "无操作权限", show_alert: true });
        }
        const ack = api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
        if (act === 'pin_card') {
            return Promise.all([ack, api(env.BOT_TOKEN, "pinChatMessage", { chat_id: msg.chat.id, message_id: msg.message_id, message_thread_id: msg.message_thread_id })]);
        }
        else if (act === 'refresh_card') {
            const [cardId] = await Promise.all([rebuildInfoCard(env, p1, msg.message_thread_id?.toString()), ack]);
            await api(env.BOT_TOKEN, "sendMessage", { chat_id: msg.chat.id, message_thread_id: msg.message_thread_id, text: cardId ? "✅ 资料卡已刷新" : "❌ 资料卡刷新失败" });
        }
        else if (['mute','unmute'].includes(act)) {
            const muted = act === 'mute';
            const uid = p1;
            await Promise.all([updUser(uid, { is_muted: muted }, env), ack]);
            await Promise.all([
                refreshCardMarkup(env, uid),
                api(env.BOT_TOKEN, "sendMessage", { chat_id: msg.chat.id, message_thread_id: msg.message_thread_id, text: muted ? "🔕 已静音" : "🔔 已取消静音" })
            ]);
        }
        else if (['block','unblock'].includes(act)) {
            const isB = act === 'block'; const uid = p1;
            await Promise.all([setUserBlocked(env, uid, isB), ack]);
            const fresh = await getUser(uid, env);
            await Promise.all([
                manageBlacklist(env, fresh, { id: uid, username: fresh.user_info.username, first_name: fresh.user_info.name }, isB),
                api(env.BOT_TOKEN, "sendMessage", { chat_id: msg.chat.id, message_thread_id: msg.message_thread_id, text: isB ? "❌ 已屏蔽" : "✅ 已解封" })
            ]);
        } else {
            await ack;
        }
    }
}

const ADMISSION_PAGE_SIZE = 8;
const ADMISSION_VIEWS = {
    allowlisted: { title: "白名单", actions: [["移出白名单", "remove"]] },
    pending: { title: "待审批", actions: [["批准", "approve"], ["拒绝", "reject"]] },
    approved: { title: "已批准", actions: [["撤销批准", "revoke"]] }
};

function admissionButton(text, ...parts) {
    return { text, callback_data: `admit:${parts.join(':')}` };
}

async function clearAdmissionDraft(id, env, messageId = null) {
    await env.TG_BOT_DB.prepare(`
        DELETE FROM config WHERE key=? AND json_valid(value)
            AND json_extract(value, '$.action')='admission_add'
            AND (? IS NULL OR json_extract(value, '$.messageId')=?)
    `).bind(`admin_state:${id}`, messageId, messageId).run();
}

async function renderAdmission(id, messageId, text, keyboard, env, parseMode) {
    const body = { chat_id: id, text, link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: keyboard } };
    if (parseMode) body.parse_mode = parseMode;
    if (!messageId) return api(env.BOT_TOKEN, "sendMessage", body);
    try {
        return await api(env.BOT_TOKEN, "editMessageText", { ...body, message_id: messageId });
    } catch (error) {
        if (isMessageNotModified(error)) return;
        if (!isMessageMissing(error)) throw error;
        return api(env.BOT_TOKEN, "sendMessage", body);
    }
}

function admissionLabel(row) {
    const info = safeParse(row.user_info_json);
    const name = row.admission_profile || [info?.name, info?.username && `@${info.username}`].filter(Boolean).join(" ");
    return [row.user_id, Array.from(String(name)).slice(0, 32).join("")].filter(Boolean).join(" · ");
}

async function showAdmissionList(id, messageId, view, page, env) {
    const db = env.TG_BOT_DB;
    const readPage = n => db.prepare(`
        SELECT user_id, admission_profile, user_info_json FROM users WHERE admission_state=?
        ORDER BY admission_requested_at, user_id LIMIT ? OFFSET ?
    `).bind(view, ADMISSION_PAGE_SIZE + 1, (n - 1) * ADMISSION_PAGE_SIZE);
    const [policyRes, pageRes] = await db.batch([
        db.prepare("SELECT key, value FROM config WHERE key IN ('enable_contact_review', 'enable_rate_limits')"),
        readPage(page)
    ]);
    const admission = policyRes?.results?.some(r => r.key === 'enable_contact_review' && r.value === 'true') || false;
    let results = pageRes?.results || [];
    if (!results.length && page > 1) {
        const { total } = await db.prepare("SELECT COUNT(*) AS total FROM users WHERE admission_state=?").bind(view).first();
        page = Math.max(1, Math.ceil(total / ADMISSION_PAGE_SIZE));
        ({ results } = await readPage(page).all());
    }

    const keyboard = [];
    if (view !== 'allowlisted') keyboard.push([
        admissionButton(view === 'pending' ? "✓ 待审批" : "待审批", "list", "pending", 1),
        admissionButton(view === 'approved' ? "✓ 已批准" : "已批准", "list", "approved", 1)
    ]);
    for (const row of results.slice(0, ADMISSION_PAGE_SIZE)) {
        keyboard.push([admissionButton(admissionLabel(row), "detail", view, page, row.user_id)]);
    }
    const nav = [];
    if (page > 1) nav.push(admissionButton("⬅️ 上一页", "list", view, page - 1));
    if (results.length > ADMISSION_PAGE_SIZE) nav.push(admissionButton("下一页 ➡️", "list", view, page + 1));
    if (nav.length) keyboard.push(nav);
    if (view === 'allowlisted') keyboard.push([admissionButton("添加用户", "add", view, page)]);
    keyboard.push([admissionButton(admission ? "关闭白名单与审批" : "开启白名单与审批",
        "toggle", view, page, admission ? "off" : "on")]);
    keyboard.push([{ text: "🔙 返回主菜单", callback_data: "config:menu" }]);
    const text = `${ADMISSION_VIEWS[view].title} · 第 ${page} 页\n白名单与审批：${admission ? "已开启" : "已关闭"}${results.length ? "" : "\n暂无用户"}`;
    return renderAdmission(id, messageId, text, keyboard, env);
}

async function showRateLimits(id, messageId, page, env) {
    const db = env.TG_BOT_DB;
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_RETENTION_MS;
    const records = `
        SELECT bucket_key, expires_at FROM rate_limits
        WHERE limited=1 AND bucket_key LIKE 'verify:%' AND expires_at>?
        UNION ALL
        SELECT 'verify:lock:' || user_id || ':0', qa_locked_until FROM users WHERE qa_locked_until>?
    `;
    const readPage = n => db.prepare(`
        SELECT bucket_key, expires_at FROM (${records})
        ORDER BY expires_at DESC, bucket_key LIMIT ? OFFSET ?
    `).bind(cutoff, cutoff, ADMISSION_PAGE_SIZE + 1, (n - 1) * ADMISSION_PAGE_SIZE);
    const [policyRes, pageRes] = await db.batch([
        db.prepare("SELECT key, value FROM config WHERE key IN ('enable_contact_review', 'enable_rate_limits')"),
        readPage(page)
    ]);
    const rateLimits = !policyRes?.results?.some(r => r.key === 'enable_rate_limits' && r.value === 'false');
    let results = pageRes?.results || [];
    if (!results.length && page > 1) {
        const { total } = await db.prepare(`SELECT COUNT(*) AS total FROM (${records})`).bind(cutoff, cutoff).first();
        page = Math.max(1, Math.ceil(total / ADMISSION_PAGE_SIZE));
        ({ results } = await readPage(page).all());
    }

    const labels = {
        'verify:user': "网页验证账号", 'verify:ip': "网页验证 IP", 'verify:start': "发起验证",
        'verify:answer': "答题提交", 'verify:lock': "错答锁定"
    };
    const entries = results.slice(0, ADMISSION_PAGE_SIZE).map(({ bucket_key, expires_at }) => {
        const index = bucket_key.indexOf(':', 'verify:'.length);
        const kind = bucket_key.slice(0, index);
        const target = bucket_key.slice(index + 1, bucket_key.lastIndexOf(':'));
        const remaining = Math.ceil((expires_at - now) / 1000);
        const status = remaining <= 0 ? "已解除" :
            rateLimits || kind === 'verify:lock' ? `刷新时剩余 ${remaining} 秒` : "已暂停";
        return `${labels[kind]} ${escape(target)} · ${status}`;
    });
    const thresholds = await Promise.all(Object.entries(VERIFY_RATE_SETTINGS).map(async ([key, label]) =>
        `${label}：${(await verificationRate(key, env)).max} 次 / 分钟`));
    const lines = [
        `验证限流 · ${rateLimits ? "已开启" : "已关闭"}`,
        ...thresholds,
        "60 秒内答错 3 次会锁定验证 2 分钟。",
        "<code>/reset</code> 只重置验证和审批，不清除限流或错答锁定。",
        "",
        `最近触发记录 · 第 ${page} 页`,
        ...(entries.length ? entries : ["暂无触发记录"])
    ];
    const nav = [];
    if (page > 1) nav.push(admissionButton("⬅️ 上一页", "list", "limits", page - 1));
    if (results.length > ADMISSION_PAGE_SIZE) nav.push(admissionButton("下一页 ➡️", "list", "limits", page + 1));
    const keyboard = nav.length ? [nav] : [];
    keyboard.push(...Object.entries(VERIFY_RATE_SETTINGS).map(([key, label]) =>
        [{ text: `设置${label}上限`, callback_data: `config:edit:${key}` }]));
    keyboard.push([
        admissionButton("刷新", "list", "limits", page),
        admissionButton(rateLimits ? "关闭限流" : "开启限流", "toggle", "limits", page, rateLimits ? "off" : "on")
    ]);
    keyboard.push([{ text: "🔙 返回主菜单", callback_data: "config:menu" }]);
    return renderAdmission(id, messageId, lines.join("\n"), keyboard, env, "HTML");
}

async function handleAdmissionCallback(cb, env) {
    const id = String(cb.from.id);
    const msg = cb.message;
    const answer = (text, show_alert = false) =>
        api(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert });
    if (!msg || msg.chat.type !== 'private' || String(msg.chat.id) !== id || !(await isPrimaryAdmin(id, env))) {
        return answer("请由主管理员在 Bot 私聊中操作。", true);
    }
    const [, operation, view, pageText, target, revision] = cb.data.split(':');
    const page = Number(pageText);
    if ((view !== 'limits' && !Object.hasOwn(ADMISSION_VIEWS, view)) ||
        !Number.isSafeInteger(page) || page < 1 || page > 1000000) {
        return answer("页面已失效，请重新打开面板。", true);
    }
    const messageId = msg.message_id;
    if (operation === 'toggle' && (target === 'on' || target === 'off')) {
        const key = view === 'limits' ? 'enable_rate_limits' : 'enable_contact_review';
        await env.TG_BOT_DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
            .bind(key, target === 'on' ? 'true' : 'false').run();
        await answer("已更新。").catch(error => console.warn("Policy callback acknowledgement failed:", error.message));
        return view === 'limits' ? showRateLimits(id, messageId, page, env) :
            showAdmissionList(id, messageId, view, page, env);
    }
    if (view === 'limits') {
        if (operation !== 'list') return answer("操作已失效，请重新打开面板。", true);
        await answer();
        return showRateLimits(id, messageId, page, env);
    }
    if (operation === 'list') {
        await answer();
        await clearAdmissionDraft(id, env, messageId);
        return showAdmissionList(id, messageId, view, page, env);
    }
    if (operation === 'cancel' && view === 'allowlisted' && target) {
        await env.TG_BOT_DB.prepare(`
            DELETE FROM config WHERE key=? AND json_valid(value)
                AND json_extract(value, '$.action')='admission_add' AND json_extract(value, '$.token')=?
        `).bind(`admin_state:${id}`, target).run();
        await answer();
        return showAdmissionList(id, messageId, view, page, env);
    }
    if (operation === 'add' && view === 'allowlisted') {
        const key = `admin_state:${id}`;
        const token = encodeURIComponent(cb.id);
        const state = { action: 'admission_add', messageId, page, token };
        const draft = JSON.stringify(state);
        await env.TG_BOT_DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
            .bind(key, draft).run();
        try {
            await answer();
            const prompt = await renderAdmission(id, messageId, "请输入要加入白名单的 Telegram 数字用户 ID。", [
                [admissionButton("取消", "cancel", view, page, token)]
            ], env);
            if (prompt?.message_id && prompt.message_id !== messageId) {
                await env.TG_BOT_DB.prepare("UPDATE config SET value=? WHERE key=? AND value=?")
                    .bind(JSON.stringify({ ...state, messageId: prompt.message_id }), key, draft).run();
            }
            return;
        } catch (error) {
            await env.TG_BOT_DB.prepare("DELETE FROM config WHERE key=? AND value=?").bind(key, draft).run();
            throw error;
        }
    }
    if (!target || !/^[1-9]\d{0,15}$/.test(target)) return answer("用户 ID 无效。", true);
    if (operation === 'detail') {
        const row = await env.TG_BOT_DB.prepare(`
            SELECT user_id, admission_profile, user_info_json, admission_requested_at
            FROM users WHERE user_id=? AND admission_state=?
        `).bind(target, view).first();
        await answer(row ? undefined : "用户状态已更新。");
        if (!row) return showAdmissionList(id, messageId, view, page, env);
        const actions = ADMISSION_VIEWS[view].actions.map(([label, action]) =>
            admissionButton(label, action, view, page, target, row.admission_requested_at ?? 0));
        return renderAdmission(id, messageId, `${ADMISSION_VIEWS[view].title}\n${admissionLabel(row)}`, [
            actions, [admissionButton("🔙 返回列表", "list", view, page)]
        ], env);
    }
    const revisionNumber = Number(revision);
    if (!ADMISSION_VIEWS[view].actions.some(([, action]) => action === operation) ||
        !revision || !Number.isSafeInteger(revisionNumber) || revisionNumber < 0) {
        return answer("操作已失效，请重新打开用户详情。", true);
    }
    const changed = await changeAdmission(operation, target, env, revisionNumber);
    await Promise.all([
        answer(changed ? "操作成功。" : "用户状态已变化，或当前无法操作。")
            .catch(error => console.warn("Admission callback acknowledgement failed:", error.message)),
        showAdmissionList(id, messageId, view, page, env),
        changed && finishAdmissionDecision(operation, target, env)
    ]);
}

async function handleAdmissionInput(id, msg, state, savedState, env) {
    const input = (msg.text || "").trim();
    if (input !== '/cancel' && !/^[1-9]\d{0,15}$/.test(input)) {
        return api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: "请输入数字用户 ID，或发送 <code>/cancel</code> 取消。", parse_mode: "HTML"
        });
    }
    const claim = await env.TG_BOT_DB.prepare("DELETE FROM config WHERE key=? AND value=?")
        .bind(`admin_state:${id}`, savedState).run();
    if (!claim.meta.changes) return;
    if (input !== '/cancel') {
        const changed = await changeAdmission('add', input, env);
        await api(env.BOT_TOKEN, "sendMessage", {
            chat_id: id, text: changed ? `✅ 已将 ${input} 加入白名单。` : `用户 ${input} 已在白名单中。`
        });
    }
    return showAdmissionList(id, state.messageId, 'allowlisted', state.page, env);
}

// --- 9. 管理控制后台面板渲染 ---
async function handleAdminConfig(cid, mid, type, key, val, env) {
    const render = (txt, kb) => api(env.BOT_TOKEN, mid?"editMessageText":"sendMessage", { chat_id: cid, message_id: mid, text: txt, parse_mode: "HTML", reply_markup: kb });
    const back = { text: "🔙 返回", callback_data: "config:menu" };
    try {
        if (!type || type === 'menu') {
            if (!key) return render("⚙️ <b>控制面板</b>", { inline_keyboard: [[{text:"📝 基础",callback_data:"config:menu:base"},{text:"🤖 自动回复",callback_data:"config:menu:ar"}], [{text:"🚫 屏蔽词",callback_data:"config:menu:kw"},{text:"🛠 过滤",callback_data:"config:menu:fl"}], [{text:"👮 协管",callback_data:"config:menu:auth"},{text:"💾 备份/通知",callback_data:"config:menu:bak"}], [{text:"白名单",callback_data:"admit:list:allowlisted:1"},{text:"审批管理",callback_data:"admit:list:pending:1"}], [{text:"🌙 营业状态",callback_data:"config:menu:busy"},{text:"限流管理",callback_data:"admit:list:limits:1"}]] });
            if (key === 'base') {
                const mode = await getCfg('captcha_mode', env);
                const captchaOn = await getBool('enable_verify', env);
                const qaOn = await getBool('enable_qa_verify', env);
                const math = (await getCfg('qa_mode', env)) === 'math';
                const maxOps = boundedSetting(await getCfg('qa_max_ops', env), DEFAULTS.qa_max_ops, 4);
                const captcha = captchaOn ? (mode === 'recaptcha' ? "Google" : "Cloudflare") : "已关闭";
                return render(`基础配置\n网页验证：${captcha}\n问题验证：${qaOn ? "已开启" : "已关闭"}\n题目模式：${math ? `自动出题（算术或小数比大小，算术最多 ${maxOps} 个运算符）` : "自定义题"}`, { inline_keyboard: [
                    [{ text: "欢迎语", callback_data: "config:edit:welcome_msg" }],
                    [{ text: "切换网页验证码", callback_data: "config:rotate_mode" }],
                    [{ text: qaOn ? "关闭问题验证" : "开启问题验证", callback_data: `config:toggle:enable_qa_verify:${!qaOn}` }],
                    [{ text: math ? "使用自定义题" : "使用自动出题", callback_data: `config:toggle:qa_mode:${math ? "custom" : "math"}` }],
                    math ? [{ text: "设置最大运算符数", callback_data: "config:edit:qa_max_ops" }] :
                        [{ text: "问题", callback_data: "config:edit:verif_q" }, { text: "答案", callback_data: "config:edit:verif_a" }],
                    [back]
                ] });
            }
            if (key === 'fl') return render("🛠 <b>过滤设置</b>", await getFilterKB(env));
            if (['ar','kw','auth'].includes(key)) return render(`列表: ${key}`, await getListKB(key, env, Number(val || 0)));
            if (key === 'bak') {
                const bid = await getCfg('backup_group_id', env), blk = await getCfg('blocked_topic_id', env);
                return render(`💾 <b>备份与通知</b>\n备份群: ${bid||"无"}\n黑名单话题: ${blk?`✅ (${blk})`:"⏳"}`, { inline_keyboard: [[{text:"设备份群",callback_data:"config:edit:backup_group_id"},{text:"清备份",callback_data:"config:cl:backup_group_id"}],[{text:"重置黑名单",callback_data:"config:cl:blocked_topic_id"}],[back]] });
            }
            if (key === 'busy') {
                const on = await getBool('busy_mode', env), msg = await getCfg('busy_msg', env);
                return render(`🌙 <b>营业状态</b>\n当前: ${on?"🔴 休息中":"🟢 营业中"}\n回复语: ${escape(msg)}`, { inline_keyboard: [[{text:`切换为 ${on?"🟢 营业":"🔴 休息"}`,callback_data:`config:toggle:busy_mode:${!on}`}], [{text:"✏️ 修改回复语",callback_data:"config:edit:busy_msg"}], [back]] });
            }
        }
        if (type === 'toggle') { await setCfg(key, val, env); return key==='busy_mode' ? handleAdminConfig(cid,mid,'menu','busy',null,env) : (['enable_qa_verify', 'qa_mode'].includes(key) ? handleAdminConfig(cid,mid,'menu','base',null,env) : render("🛠 <b>过滤设置</b>", await getFilterKB(env))); }
        if (type === 'cl') { await setCfg(key, key==='authorized_admins'?'[]':'', env); return handleAdminConfig(cid, mid, 'menu', key==='blocked_topic_id'?'bak':(key==='authorized_admins'?'auth':'bak'), null, env); }
        if (type === 'del') {
            const realK = key==='kw'?'block_keywords':(key==='auth'?'authorized_admins':'keyword_responses');
            let l = await getJsonCfg(realK, env);
            if (key === 'ar') l = l.filter(i => (i.id || "").toString() !== val);
            else {
                const index = Number(val);
                l = Number.isInteger(index) ? l.filter((_, i) => i !== index) : l.filter(i => (i.id||i).toString() !== val);
            }
            await setCfg(realK, JSON.stringify(l), env);
            return render(`列表: ${key}`, await getListKB(key, env));
        }
        if (type === 'edit' || type === 'add') {
            await setCfg(`admin_state:${cid}`, JSON.stringify({ action: 'input', key: key + (type==='add'?'_add':'') }), env);
            let promptText = `请输入 ${escape(key)} 的值（<code>/cancel</code> 取消）：`;
            if (Object.hasOwn(VERIFY_RATE_SETTINGS, key)) promptText =
                `请输入${VERIFY_RATE_SETTINGS[key]}每分钟上限（1–600，<code>/cancel</code> 取消）。`;
            if (key === 'qa_max_ops') promptText = "请输入最大运算符数（1–4，<code>/cancel</code> 取消）。";
            if (key === 'ar' && type === 'add') promptText = `请输入自动回复规则，格式：\n<b>关键词===回复内容</b>\n\n例如：价格===请联系人工客服\n（<code>/cancel</code> 取消）`;
            if (key === 'welcome_msg') promptText = `请发送新的欢迎语（<code>/cancel</code> 取消）：\n\n• 支持 <b>文字</b> 或 <b>图片/视频/GIF</b>\n• 支持占位符: {name}\n• 直接发送媒体即可`;
            return api(env.BOT_TOKEN, "editMessageText", { chat_id: cid, message_id: mid, text: promptText, parse_mode: "HTML" });
        }
    } catch (e) {
        console.error("Admin Config Failed:", e);
        await deleteCfg(`admin_state:${cid}`, env).catch(() => {});
        return api(env.BOT_TOKEN, "sendMessage", { chat_id: cid, text: "❌ 面板加载失败，请稍后重试" });
    }
}

async function getFilterKB(env) {
    const filters = [
        [["转发", "enable_forward_forwarding"], ["媒体", "enable_image_forwarding"]],
        [["语音", "enable_audio_forwarding"], ["贴纸", "enable_sticker_forwarding"]],
        [["链接", "enable_link_forwarding"], ["个人转发", "enable_user_forwarding"]],
        [["群组转发", "enable_group_forwarding"], ["频道转发", "enable_channel_forwarding"]],
        [["文本", "enable_text_forwarding"]]
    ];
    const keyboard = await Promise.all(filters.map(row => Promise.all(row.map(async ([label, key]) => {
        const enabled = await getBool(key, env);
        return { text: `${label} ${enabled ? "✅" : "❌"}`, callback_data: `config:toggle:${key}:${!enabled}` };
    }))));
    keyboard.push([{ text: "🔙 返回", callback_data: "config:menu" }]);
    return { inline_keyboard: keyboard };
}

async function getListKB(type, env, page = 0) {
    const k = type==='ar'?'keyword_responses':(type==='kw'?'block_keywords':'authorized_admins');
    const l = await getJsonCfg(k, env);
    const list = Array.isArray(l) ? l : [];
    const totalPages = Math.max(1, Math.ceil(list.length / RULE_PAGE_SIZE));
    const currentPage = Math.min(Math.max(Math.floor(page) || 0, 0), totalPages - 1);
    const start = currentPage * RULE_PAGE_SIZE;
    const pageItems = list.slice(start, start + RULE_PAGE_SIZE);
    const btns = pageItems.map((i, idx) => {
        const absoluteIndex = start + idx;
        const label = type === 'ar' ? i.keywords : i;
        const preview = Array.from(String(label || "")).slice(0, 24).join("");
        const deleteKey = type === 'ar' ? (i.id || absoluteIndex) : absoluteIndex;
        return [{ text: `🗑 ${absoluteIndex + 1}. ${preview}`, callback_data: `config:del:${type}:${deleteKey}` }];
    });
    const nav = [];
    if (currentPage > 0) nav.push({ text: "⬅️ 上一页", callback_data: `config:menu:${type}:${currentPage - 1}` });
    if (currentPage < totalPages - 1) nav.push({ text: "下一页 ➡️", callback_data: `config:menu:${type}:${currentPage + 1}` });
    if (nav.length) btns.push(nav);
    btns.push([{ text: "➕ 添加", callback_data: `config:add:${type}` }], [{ text: "🔙 返回", callback_data: "config:menu" }]);
    return { inline_keyboard: btns };
}

async function handleAdminInput(id, msg, state, env) {
    const txt = msg.text || "";
    if (txt === '/cancel') { await deleteCfg(`admin_state:${id}`, env); return handleAdminConfig(id, null, 'menu', null, null, env); }
    let k = state.key, val = txt;
    try {
        const rateSetting = Object.hasOwn(VERIFY_RATE_SETTINGS, k);
        if (rateSetting || k === 'qa_max_ops') {
            const max = rateSetting ? 600 : 4;
            const value = boundedSetting(txt.trim(), 0, max);
            if (!value || !/^\d+$/.test(txt.trim())) return api(env.BOT_TOKEN, "sendMessage", {
                chat_id: id, text: `请输入 1–${max} 的整数，或发送 <code>/cancel</code> 取消。`, parse_mode: "HTML"
            });
            await env.TG_BOT_DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
                .bind(k, String(value)).run();
            await deleteCfg(`admin_state:${id}`, env);
            return rateSetting ? showRateLimits(id, null, 1, env) : handleAdminConfig(id, null, 'menu', 'base', null, env);
        }
        if (k === 'welcome_msg') {
            if (msg.photo || msg.video || msg.animation) {
                let fileId, type;
                if (msg.photo) { type = 'photo'; fileId = msg.photo[msg.photo.length - 1].file_id; }
                else if (msg.video) { type = 'video'; fileId = msg.video.file_id; }
                else if (msg.animation) { type = 'animation'; fileId = msg.animation.file_id; }
                val = JSON.stringify({ type: type, file_id: fileId, caption: msg.caption || "" });
            } else { val = txt; }
        }
        else if (k.endsWith('_add')) {
            k = k.replace('_add', ''); const realK = k==='ar'?'keyword_responses':(k==='kw'?'block_keywords':'authorized_admins'); const list = await getJsonCfg(realK, env);
            if (k === 'ar') {
                const sep = txt.indexOf('===');
                const kk = sep >= 0 ? txt.slice(0, sep).trim() : '';
                const rr = sep >= 0 ? txt.slice(sep + 3).trim() : '';
                if (!kk || !rr) return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "❌ 格式识别异常，请使用：关键词===回复内容" });
                if (!validateRulePattern(kk)) return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "❌ 正则语法无效、过长或包含不安全回溯模式，请修改后重试。" });
                list.push({ keywords: kk, response: rr, id: Date.now() });
            } else if (k === 'kw') {
                const kw = txt.trim();
                if (!validateRulePattern(kw)) return api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: "❌ 屏蔽词正则无效、过长或包含不安全回溯模式，请修改后重试。" });
                list.push(kw);
            } else {
                list.push(txt.trim());
            }
            val = JSON.stringify(list); k = realK;
        } else if (k === 'authorized_admins') { val = JSON.stringify(txt.split(/[,，]/).map(s => s.trim()).filter(Boolean)); }
        await setCfg(k, val, env); await deleteCfg(`admin_state:${id}`, env);
        const displayVal = (val.startsWith('{') && k === 'welcome_msg') ? "[媒体配置组合]" : val.substring(0,100);
        await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: `✅ ${k} 规则已写入:\n${displayVal}` });
        await handleAdminConfig(id, null, 'menu', null, null, env);
    } catch (e) { await api(env.BOT_TOKEN, "sendMessage", { chat_id: id, text: `❌ 指令提交受阻: ${e.message}` }); }
}

// --- 10. 工具函数池 (Pure Functions) ---
const getBool = async (k, e) => (await getCfg(k, e)) === 'true';
const getJsonCfg = async (k, e) => {
    const raw = await getCfg(k, e);
    if (CACHE.ts) {
        if (CACHE.json.version !== CACHE.configVersion) {
            CACHE.json.version = CACHE.configVersion;
            CACHE.json.map.clear();
        }
        if (CACHE.json.map.has(k)) return CACHE.json.map.get(k);
        const parsed = safeParse(raw, []);
        CACHE.json.map.set(k, parsed);
        return parsed;
    }
    return safeParse(raw, []);
};
const escape = t => (t||"").toString().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const escapeHtmlAttr = t => escape(t).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const safeJsonForScript = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

async function batchDeleteMessages(token, chatId, ids) {
    let deleted = 0;
    for (let i = 0; i < ids.length; i += MAX_BATCH_DELETE) {
        const chunk = ids.slice(i, i + MAX_BATCH_DELETE);
        try {
            await api(token, "deleteMessages", { chat_id: chatId, message_ids: chunk });
            deleted += chunk.length;
        } catch {
            const results = await Promise.allSettled(
                chunk.map(mid => api(token, "deleteMessage", { chat_id: chatId, message_id: mid }))
            );
            deleted += results.filter(r => r.status === 'fulfilled').length;
        }
    }
    return deleted;
}

function parseIdsToSet(str) {
    const key = (str || "").toString();
    const cached = CACHE.idSets.get(key);
    if (cached) return cached;
    const set = new Set(key.split(/[,，]/).map(s => s.trim()).filter(Boolean));
    if (CACHE.idSets.size >= 32) CACHE.idSets.clear();
    CACHE.idSets.set(key, set);
    return set;
}

async function getAdminSets(env) {
    const now = Date.now();
    if (CACHE.admin.ts && now - CACHE.admin.ts < CACHE.admin.ttl) return CACHE.admin;

    const primary = parseIdsToSet(env.ADMIN_IDS || "");
    const authList = await getJsonCfg('authorized_admins', env);
    const auth = new Set([...primary, ...((Array.isArray(authList) ? authList : []).map(x => x.toString()))]);
    CACHE.admin = { ts: now, ttl: CACHE.admin.ttl, primary, auth };
    return CACHE.admin;
}

const isPrimaryAdmin = async (id, e) => parseIdsToSet(e.ADMIN_IDS || "").has(id.toString());
const isAuthAdmin = async (id, e) => (await getAdminSets(e)).auth.has(id.toString());

function parseDelCommand(raw) {
    const s = (raw || "").trim().toLowerCase();
    if (!s.startsWith("/del")) return null;
    const cmd = s.split(/\s+/, 2)[0];
    if (!/^\/del(@[a-z0-9_]+)?$/i.test(cmd)) return null;
    const rest = s.slice(cmd.length).trim();
    if (!rest) return { type: "single" };
    if (rest === "all") return { type: "all" };
    if (/^\d+$/.test(rest)) {
        const count = parseInt(rest, 10);
        return count > 0 && count <= MAX_BATCH_DELETE ? { type: "count", count } : { type: "invalid" };
    }
    return { type: "invalid" };
}

function parseAdminCommand(raw) {
    const s = (raw || "").trim();
    const match = s.match(/^\/(ban|unban|card|terminate)(?:@[a-z0-9_]+)?(?:\s+(-?\d+))?\s*$/i);
    return match ? { command: match[1].toLowerCase(), arg: match[2] || "" } : null;
}

function validateRulePattern(pattern) {
    if (!pattern || typeof pattern !== "string") return false;
    const p = pattern.trim();
    if (!p || p.length > REGEX_MAX_PATTERN_LEN) return false;
    if (REGEX_REJECT_PATTERNS.some(re => re.test(p))) return false;
    try { new RegExp(p, 'i'); return true; } catch { return false; }
}

function safeRegexTest(pattern, text) {
    try {
        if (!pattern || typeof pattern !== "string") return false;
        const p = pattern.trim();
        let re = CACHE.regex.get(p);
        if (re === undefined) {
            if (CACHE.regex.size >= 256) CACHE.regex.clear();
            re = validateRulePattern(p) ? new RegExp(p, 'i') : null;
            CACHE.regex.set(p, re);
        }
        if (!re) return false;
        const t = (text || "").toString();
        return re.test(t.length > REGEX_MAX_TEXT_LEN ? t.slice(0, REGEX_MAX_TEXT_LEN) : t);
    } catch {
        return false;
    }
}

function isMessageNotModified(error) {
    return String(error?.message || "").toLowerCase().includes("message is not modified");
}

function isMessageMissing(error) {
    const message = String(error?.message || "").toLowerCase();
    return message.includes("message to edit not found");
}

function isTopicMissing(error) {
    return /message thread not found|message_thread_invalid|topic_deleted/i.test(String(error?.message || ""));
}

async function isTelegramWebhook(req, env) {
    const secret = (env.TELEGRAM_WEBHOOK_SECRET || "").toString();
    if (!secret) return false;
    const header = req.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    return timingSafeEqualStr(header, secret);
}

const textEncoder = new TextEncoder();
async function sha256Cached(str) {
    const cached = CACHE.hashes.get(str);
    if (cached) return cached;
    const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(str));
    if (CACHE.hashes.size >= 32) CACHE.hashes.clear();
    CACHE.hashes.set(str, digest);
    return digest;
}
async function timingSafeEqualStr(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const [aHash, bHash] = await Promise.all([
        crypto.subtle.digest("SHA-256", textEncoder.encode(a)),
        sha256Cached(b)
    ]);
    if (typeof crypto.subtle.timingSafeEqual === "function") {
        return crypto.subtle.timingSafeEqual(aHash, bHash);
    }
    const left = new Uint8Array(aHash), right = new Uint8Array(bHash);
    let diff = 0;
    for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
    return diff === 0;
}

function genNonce(bytes = 24) {
    const data = new Uint8Array(bytes);
    crypto.getRandomValues(data);
    return btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmacSha256(key, data) {
    const enc = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey("raw", key instanceof Uint8Array ? key : enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data)));
}

function hex(bytes) {
    return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function verifyTelegramInitData(initData, botToken, maxAgeSec = 600) {
    if (!initData || !botToken) return null;
    const params = new URLSearchParams(initData);
    const receivedHash = params.get("hash") || "";
    if (!receivedHash) return null;
    params.delete("hash");

    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Math.abs(Math.floor(Date.now() / 1000) - authDate) > maxAgeSec) return null;

    const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
    const secret = await hmacSha256("WebAppData", botToken);
    const calcHash = hex(await hmacSha256(secret, checkString));
    if (!(await timingSafeEqualStr(calcHash, receivedHash))) return null;

    const user = safeParse(params.get("user"), null);
    return user?.id ? { userId: user.id.toString(), user } : null;
};

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// HTML `<a>` 标签组装逻辑：穿透安全审查拦截，对无用户名账号建立伪链接
const getUMeta = (tgUser, dbUser, d) => {
    const id = tgUser.id.toString();
    const firstName = tgUser.first_name || "";
    const lastName = tgUser.last_name || "";
    let name = (firstName + " " + lastName).trim();
    if (!name) name = "未命名匿名用户";

    // 文本级伪链接构建协议
    const safeName = `<a href="tg://user?id=${id}"><b>${escape(name)}</b></a>`;
    const noteText = dbUser.user_info && dbUser.user_info.note ? String(dbUser.user_info.note) : "";
    const note = noteText ? `\n📝 <b>附加备注:</b> ${escape(noteText)}` : "";
    const labelDisplay = tgUser.username ? `@${tgUser.username}` : "未设公开ID";
    const timeStr = new Date(d*1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

    // 检测并显示屏蔽状态
    let blockStatus = "";
    let botBlockedTime = "";
    if (dbUser.is_blocked) {
        blockStatus = `\n🚫 <b>管理员屏蔽:</b> 是`;
    }
    if (dbUser.user_info && dbUser.user_info.bot_blocked) {
        botBlockedTime = new Date(dbUser.user_info.bot_blocked_ts || d*1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
        blockStatus += `\n⛔ <b>用户屏蔽Bot:</b> 是 (${botBlockedTime})`;
    }

    return {
        userId: id,
        name,
        username: tgUser.username,
        topicName: name.substring(0, 128),
        note: noteText,
        isBlocked: Boolean(dbUser.is_blocked),
        botBlockedTime,
        timeStr,
        card: `<b>🪪 用户身份卡片</b>\n---\n👤: ${safeName}\n🏷️: ${labelDisplay}\n🆔: <code>${id}</code>${note}${blockStatus}\n🕒: <code>${timeStr}</code>`
    };
};

async function syncTopicProfile(u, tgUser, env) {
    const meta = getUMeta(tgUser, u, Date.now() / 1000);
    const nextInfo = { ...(u.user_info || {}) };
    let dirty = false;

    if (nextInfo.name !== meta.name) {
        nextInfo.name = meta.name;
        dirty = true;
    }
    if (nextInfo.username !== meta.username) {
        nextInfo.username = meta.username;
        dirty = true;
    }

    if (u.topic_id && meta.topicName && nextInfo.topic_name !== meta.topicName) {
        await api(env.BOT_TOKEN, "editForumTopic", {
            chat_id: env.ADMIN_GROUP_ID,
            message_thread_id: u.topic_id,
            name: meta.topicName
        }).catch(() => {});
        nextInfo.topic_name = meta.topicName;
        dirty = true;
    }

    if (dirty) {
        u.user_info = nextInfo;
        await updUser(u.user_id, { user_info: nextInfo }, env);
    }

    return meta;
}

// 动态键盘矩阵构建：支持无用户名用户的 tg://user 链接（隐私受限时由调用方降级移除）
const getBtns = (id, blk, username, muted = false, allowUserLink = true) => {
    const btns = [];

    if (username) {
        btns.push([{ text: "👤 访问个人主页", url: `https://t.me/${username}` }]);
    } else if (allowUserLink && id) {
        btns.push([{ text: "👤 访问个人主页", url: `tg://user?id=${id}` }]);
    }

    btns.push([{ text: blk ? "✅ 执行解封" : "🚫 执行屏蔽", callback_data: `${blk ? 'unblock' : 'block'}:${id}` }]);
    btns.push([{ text: muted ? "🔔 取消静音" : "🔕 静音", callback_data: `${muted ? 'unmute' : 'mute'}:${id}` }, { text: "🔄 刷新资料卡", callback_data: `refresh_card:${id}` }]);
    btns.push([{ text: "✏️ 录入备注", callback_data: `note:set:${id}` }, { text: "📌 提升置顶", callback_data: `pin_card:${id}` }]);

    return { inline_keyboard: btns };
};
