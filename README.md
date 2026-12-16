# Orion Script Lib

个人常用脚本与代理资源集合，包含 Surge 模块、分流规则、Sub-Store 脚本、Emby 图标库、macOS Homebrew 升级维护、TeleBox 部署管理及 Cloudflare Worker 工具。

## 目录结构

```text
.
├── Cloudflare/
│   ├── shlink/
│   ├── lskypro-bot/
│   └── tg-bot/
├── Homebrew/
│   ├── README.md
│   ├── brew-upgrade-manager-bootstrap.sh
│   └── brew-upgrade-manager.sh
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
├── rule/wechat/
│   ├── README.md
│   ├── WeChat.list
│   └── WeChat-IP.list
├── substore/
│   ├── README.md
│   └── rename.js
└── Telebox/
    ├── README.md
    ├── installTeleBox.sh
    ├── telebox.sh
    └── telebox-docker.sh
```

## 内容说明

| 路径 | 用途 | 适用环境 |
| --- | --- | --- |
| `module/<模块>/surge/` | Surge 模块（`.sgmodule`，高德/微信每日自动同步） | Surge / Egern |
| `module/<模块>/loon/` | Loon 插件（`.plugin`，与 Surge 同步生成） | Loon |
| `module/<模块>/stash/` | Stash 覆写（`.stoverride`，与 Surge 同步生成） | Stash |
| `module/<模块>/shadowrocket/` | Shadowrocket 模块（`.module`，与 Surge 同步生成） | Shadowrocket |
| `rule/wechat/` | 微信与海外 WeChat 直连规则集（`WeChat.list` / `WeChat-IP.list`，每日同步上游） | Surge / Loon / Clash / Stash / Egern / Shadowrocket |
| `substore/rename.js` | Sub-Store 节点批量重命名脚本 | Sub-Store |
| `icons/Sakura-EmbyIcon/` | Emby 透明图标库与索引（每日同步上游） | Emby / 代理客户端 |
| `Homebrew/brew-upgrade-manager.sh` | 更新 Homebrew、执行 `brew doctor`、升级 Formulae 和 Casks、清理旧缓存 | macOS |
| `Telebox/installTeleBox.sh` | TeleBox 多实例 PM2 管理脚本，支持安装/更新、账号切换、依赖重装、状态和日志 | Debian / Ubuntu |
| `Telebox/telebox.sh` | TeleBox 单实例全新安装脚本，清理旧目录后使用 PM2 托管运行 | Debian / Ubuntu |
| `Telebox/telebox-docker.sh` | TeleBox Docker Compose 菜单式管理脚本，支持安装、卸载、启停、重装、日志、备份、恢复 | Linux + Docker |
| `Cloudflare/tg-bot/worker.js` | Telegram 双向客服 Bot 的 Cloudflare Worker 代码，使用 D1 存储配置、用户和消息状态 | Cloudflare Workers |
| `Cloudflare/lskypro-bot/lskypro-telegram-worker.js` | Telegram 图片上传 Bot 的 Cloudflare Worker 代码，把图片上传到 Lsky Pro 并返回 Markdown 链接 | Cloudflare Workers |
| `Cloudflare/shlink/src/index.js` | Telegram 短链 Bot 与 Gitea Raw 代理 | Cloudflare Workers |

各目录的详细说明：

- `module/README.md`
- `rule/wechat/README.md`
- `substore/README.md`
- `Homebrew/README.md`
- `Telebox/README.md`
- `Cloudflare/shlink/README.md`
- `Cloudflare/tg-bot/README.md`
- `Cloudflare/lskypro-bot/README.md`

## 快速使用

### Homebrew 升级脚本

```bash
chmod +x Homebrew/brew-upgrade-manager.sh
./Homebrew/brew-upgrade-manager.sh
```

如果终端宽度识别异常，可以手动指定宽度：

```bash
./Homebrew/brew-upgrade-manager.sh --width 130
```

注意：

- 脚本内不包含明文 sudo 密码；配合 `Homebrew/brew-upgrade-manager-bootstrap.sh` 使用时，首次输入将加密保存至 macOS Keychain。
- Cask 升级使用 Homebrew 原生 `brew upgrade --cask --greedy`，无需额外第三方 tap。

### TeleBox 直接部署

推荐使用生产级脚本：

```bash
chmod +x Telebox/telebox.sh
./Telebox/telebox.sh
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
chmod +x Telebox/telebox-docker.sh
sudo ./Telebox/telebox-docker.sh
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
Cloudflare/tg-bot/worker.js
```

更完整的部署说明见：

```text
Cloudflare/tg-bot/README.md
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
Cloudflare/lskypro-bot/lskypro-telegram-worker.js
```

更完整的部署说明见：

```text
Cloudflare/lskypro-bot/README.md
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
