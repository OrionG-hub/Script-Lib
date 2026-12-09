# Telegram Bot Worker

部署在 Cloudflare Workers + D1 上的 Telegram 双向私聊中继 Bot（v3.68）。用户私聊消息转发到管理群独立话题（Forum Topic），管理员在话题内直接回复即可回传用户。

基于 [huliyoudiangou/TG_Chat_Bot-D1](https://github.com/huliyoudiangou/TG_Chat_Bot-D1)（fork 自 [moistrr/TGbot-D1](https://github.com/moistrr/TGbot-D1)）二次优化，MIT License。

## 核心能力

- **双向中继**：每用户独立话题 + 资料卡（原位编辑、D1 锁防并发重复建卡、兼容无 `username`、话题失效自愈）；移除“已送达 / 已回复”回执。
- **消息同步**：支持引用回复、双向编辑同步、双向 `/del` 删除、`>` / `》` 引用块渲染、媒体欢迎语与冷备份群归档。
- **验证与准入**：
  - 支持 Cloudflare Turnstile / Google reCAPTCHA 网页验证（校验 WebApp `initData` 与 nonce）及问答验证（自定义或自动算术/小数比较题），支持分维度每分钟限流与错答锁定。
  - 可选开启 **白名单与审批**：开启后白名单用户免验证直通，其他用户验证后进入待审批队列；管理群自动创建 **待审批** 话题并推送审批卡，点击 **预览消息** 直接在审批卡内回显最近 5 条待转发消息并可 **返回审批**，批准后按序补发，拒绝则清空队列。
- **风控与过滤**：按消息类型（文本、媒体、链接、音频、贴纸/GIF、转发来源）独立开关；关键词自动回复（`关键词===回复内容`）、安全正则屏蔽词累计封禁、忙碌模式、黑名单话题与协管授权。
- **性能优化**：Schema 迁移版本号短路（冷启动仅 1 次 D1 校验）、60s 配置/协管内存缓存、高频读写 `db.batch` 合并、审批/建话题/发卡/置顶并发化。

## 环境变量与绑定

D1 数据库绑定名必须为 `TG_BOT_DB`（首次运行自动建表与索引）。

| 变量 | 必需 | 说明 |
| --- | :---: | --- |
| `BOT_TOKEN` | 是 | Telegram Bot Token |
| `ADMIN_IDS` | 是 | 主管理员数字 ID，多个用逗号分隔 |
| `ADMIN_GROUP_ID` | 是 | 开启 Topics 的管理群 ID（`-100...`） |
| `WORKER_URL` | 是 | Worker HTTPS 公开地址，不带结尾斜杠 |
| `TELEGRAM_WEBHOOK_SECRET` | 是 | Webhook 密钥，须与 `setWebhook` 的 `secret_token` 一致 |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | 否 | Cloudflare Turnstile 密钥 |
| `RECAPTCHA_SITE_KEY` / `RECAPTCHA_SECRET_KEY` | 否 | Google reCAPTCHA 密钥 |
| `WELCOME_MESSAGE` / `VERIF_QUESTION` / `VERIF_ANSWER` | 否 | 默认欢迎语与问答验证初始值（面板修改优先存 D1） |

## 快速部署

1. 创建 Bot 并拉入开启 **Topics** 的管理群，授予发送消息、管理话题、置顶消息权限。
2. 创建 D1 数据库并绑定为 `TG_BOT_DB`，部署 [worker.js](worker.js)（`wrangler deploy` 会自动读取 `wrangler.toml` 中的每分钟 Cron Trigger；控制台手动部署需额外添加每分钟 Cron Trigger 用于续跑审批队列）。
3. 配置环境变量并设置 Webhook：
   ```bash
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
     -d "url=<WORKER_URL>" \
     -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
   ```
4. 访问 `GET <WORKER_URL>/` 返回 `Bot v3.68 Active` 即就绪；主管理员私聊 Bot 发送 `/start` 打开控制面板。

> Webhook 路由：`GET /` 健康检查、`GET /verify` WebApp 验证页、`POST /submit_token` 验证提交、`POST /` Telegram Webhook 入口。

## 常用命令

| 场景 | 命令 | 说明 |
| --- | --- | --- |
| 主管理员私聊 | `/start` / `/help` | 打开配置面板 / 查看帮助 |
| 主管理员私聊 | `/whitelist [list [页码] \| add\|remove <ID>]` | 管理免验证白名单 |
| 主管理员私聊 | `/review [list [页码] \| approve\|reject\|revoke <ID>]` | 查看或处理审批 |
| 主管理员私聊 | `/reset <ID>` | 重置用户验证与审批状态（保留话题、封禁与白名单） |
| 管理群话题内 | `/ban` / `/unban` / `/card` / `/terminate` | 封禁 / 解封 / 刷新资料卡 / 删除话题 |
| 双向删除 | `/del` / `/del N` / `/del all` | 引用单删（用户仅可删自己）；管理员支持批量删（上限 100）及主管理员清空 |

> 若管理员回复提示“用户已屏蔽 Bot”，资料卡会自动标记屏蔽状态；需用户解除屏蔽并重新发送 `/start` 恢复。

## 本地测试

需要 Node.js 22.13+，在当前目录执行：

```bash
npm test                  # 全部单元与集成测试（内置 SQLite 模拟 D1）
npm run test:integration  # 仅运行 Webhook 集成测试
npm run test:coverage     # 查看覆盖率
```
