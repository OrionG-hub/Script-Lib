# Orion Script Lib

个人常用脚本与代理资源集合，包含 Surge 模块、分流规则、Emby 图标库、TeleBox 部署管理及 Cloudflare Worker 工具。

## 目录结构

```text
.
├── docs/
│   └── install.html
├── icons/
│   └── Sakura-EmbyIcon/
├── module/
│   ├── README.md
│   ├── amap/
│   ├── google/
│   ├── ippure/
│   ├── ireloc/
│   ├── telegram/
│   └── wechat/
├── rule/
│   ├── ai/
│   │   ├── README.md
│   │   ├── Muse.list
│   │   ├── Gemini.list
│   │   ├── ChatGPT.list
│   │   ├── ChatGPT-IP.list
│   │   ├── Claude.list
│   │   └── Claude-IP.list
│   └── wechat/
│       ├── README.md
│       ├── WeChat.list
│       └── WeChat-IP.list
├── scripts/
│   └── telebox/
│       ├── README.md
│       ├── installTeleBox.sh
│       ├── telebox.sh
│       └── telebox-docker.sh
└── workers/
    ├── lskypro-bot/
    ├── shlink/
    └── tg-bot/
```

## 内容说明

### 代理与订阅资源

| 路径 | 用途 | 适用环境 |
| --- | --- | --- |
| `module/<模块>/surge/` | Surge 模块（`.sgmodule`，高德/微信每日自动同步） | Surge / Egern |
| `module/<模块>/loon/` | Loon 插件（`.plugin`，与 Surge 同步生成） | Loon |
| `module/<模块>/stash/` | Stash 覆写（`.stoverride`，与 Surge 同步生成） | Stash |
| `module/<模块>/shadowrocket/` | Shadowrocket 模块（`.module`，与 Surge 同步生成） | Shadowrocket |
| `rule/ai/` | 四款 AI（Muse / Gemini / ChatGPT / Claude）域名与 IP/ASN 分流规则集（每日同步多上游） | Surge / Loon / Clash / Stash / Egern / Shadowrocket |
| `rule/wechat/` | 微信与海外 WeChat 直连规则集（`WeChat.list` / `WeChat-IP.list`，每日同步上游） | Surge / Loon / Clash / Stash / Egern / Shadowrocket |
| `icons/Sakura-EmbyIcon/` | Emby 透明图标库与索引（每日同步上游） | Emby / 代理客户端 |

### Cloudflare Workers

| 路径 | 用途 | 适用环境 |
| --- | --- | --- |
| `workers/tg-bot/worker.js` | Telegram 双向客服 Bot 的 Cloudflare Worker 代码，使用 D1 存储配置、用户和消息状态 | Cloudflare Workers |
| `workers/lskypro-bot/lskypro-telegram-worker.js` | Telegram 图片上传 Bot 的 Cloudflare Worker 代码，把图片上传到 Lsky Pro 并返回 Markdown 链接 | Cloudflare Workers |
| `workers/shlink/src/index.js` | Telegram 短链 Bot 与 Gitea Raw 代理 | Cloudflare Workers |

### 服务器脚本

| 路径 | 用途 | 适用环境 |
| --- | --- | --- |
| `scripts/telebox/installTeleBox.sh` | TeleBox 多实例 PM2 管理脚本，支持安装/更新、账号切换、依赖重装、状态和日志 | Debian / Ubuntu |
| `scripts/telebox/telebox.sh` | TeleBox 单实例全新安装脚本，清理旧目录后使用 PM2 托管运行 | Debian / Ubuntu |
| `scripts/telebox/telebox-docker.sh` | TeleBox Docker Compose 菜单式管理脚本，支持安装、卸载、启停、重装、日志、备份、恢复 | Linux + Docker |

各目录的详细说明：

- `module/README.md`
- `rule/ai/README.md`
- `rule/wechat/README.md`
- `scripts/telebox/README.md`
- `workers/shlink/README.md`
- `workers/tg-bot/README.md`
- `workers/lskypro-bot/README.md`

## 快速使用

### TeleBox 直接部署

推荐使用生产级脚本：

```bash
chmod +x scripts/telebox/telebox.sh
./scripts/telebox/telebox.sh
```

脚本会执行：

- 清理旧 TeleBox 服务和目录。
- 安装 `curl`、`git`、`build-essential`、Node.js 20。
- 克隆 `https://github.com/TeleBoxDev/TeleBox.git` 到 `$HOME/telebox`。
- 引导 Telegram 首次登录。
- 使用 PM2 启动并配置开机自启。

安装完成后常用命令：

```bash
pm2 status telebox
pm2 logs telebox
pm2 restart telebox
pm2 stop telebox
```

### TeleBox Docker 部署

```bash
chmod +x scripts/telebox/telebox-docker.sh
sudo ./scripts/telebox/telebox-docker.sh
```

脚本会进入交互式菜单，支持：

- 安装、卸载、关闭、启动、重启、重装 TeleBox。
- 查看日志、进入容器、查看容器信息。
- 备份和恢复 TeleBox 数据。

数据默认保存在：

```text
/root/Docker_Telebox/<容器名称>
```

### Cloudflare Telegram Bot

Worker 代码位于：

```text
workers/tg-bot/worker.js
```

更完整的部署说明见：

```text
workers/tg-bot/README.md
```

核心依赖：

- Cloudflare Workers
- Cloudflare D1 数据库，绑定名必须为 `TG_BOT_DB`
- Telegram Bot Token
- 开启话题功能的 Telegram 超级群组
- Cloudflare Turnstile 或 Google reCAPTCHA，可按配置开启或关闭

主要环境变量：

| 变量名 | 说明 |
| --- | --- |
| `BOT_TOKEN` | Telegram Bot Token |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram Webhook secret token（必需，用于校验 Webhook 请求） |
| `ADMIN_IDS` | 管理员 Telegram ID，多个 ID 用英文逗号分隔 |
| `ADMIN_GROUP_ID` | 管理群组 ID，需要是开启话题的超级群组 |
| `WORKER_URL` | Worker 完整访问地址，不带末尾斜杠 |
| `TURNSTILE_SITE_KEY` | Cloudflare Turnstile 站点密钥 |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile 密钥 |
| `RECAPTCHA_SITE_KEY` | Google reCAPTCHA v2 站点密钥 |
| `RECAPTCHA_SECRET_KEY` | Google reCAPTCHA v2 密钥 |

### Cloudflare Lsky Pro Telegram Bot

Worker 代码位于：

```text
workers/lskypro-bot/lskypro-telegram-worker.js
```

更完整的部署说明见：

```text
workers/lskypro-bot/README.md
```

核心依赖：

- Cloudflare Workers
- Cloudflare D1 数据库，绑定名必须为 `DB`
- Telegram Bot Token
- Lsky Pro API Token

主要环境变量：

| 变量名 | 说明 |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot Token |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram Webhook secret token |
| `ALLOWED_TELEGRAM_USER_IDS` | 允许使用 Bot 的 Telegram user id，多个 ID 用英文逗号分隔 |
| `LSKY_API_URL` | Lsky Pro 上传接口地址 |
| `LSKY_TOKEN` | Lsky Pro API Token |
| `SHLINK_API_URL` | Shlink 服务地址 |
| `SHLINK_API_KEY` | Shlink API Key |
| `SHORTEN_ALLOWED_HOSTS` | 允许生成短链的图床域名，默认 `img.orionc.me` |
| `LSKY_PERMISSION` | Lsky Pro 图片权限，可选 |
| `LSKY_STRATEGY_ID` | Lsky Pro 存储策略 ID，可选 |
| `MAX_FILE_MB` | 单文件大小上限，默认 `25` |
| `MAX_UPLOAD_QUEUE_IMAGES` | 单个相册最多排队图片数量，默认 `100` |
| `ALBUM_WAIT_SECONDS` | 相册收集等待时间，默认 `2` |

## 安全提示

- 运行脚本前先检查目标路径，尤其是包含清理、重装、卸载逻辑的 TeleBox 脚本。
- 不要把 Bot Token、API Hash、管理员 ID、密码等敏感信息提交到公开仓库。
- Docker 脚本需要 root 权限，并会创建或删除容器与 `/root/Docker_Telebox` 下的数据目录。
- Cloudflare Worker 部署后，请通过 Telegram `setWebhook` 绑定自己的 Worker 地址。
- Lsky Pro 上传 Bot 会在首次处理消息时自动初始化 D1 表（也可通过 `POST /init` 携带 `X-Telegram-Bot-Api-Secret-Token` 请求头手动初始化）。

## 维护建议

- 每次修改脚本后，先用 `bash -n <script>` 做语法检查。
- 涉及服务器安装的脚本，建议先在测试 VPS 或临时容器中跑一遍。
- 如果新增脚本，请同步更新本 README 的目录结构和脚本说明表。
