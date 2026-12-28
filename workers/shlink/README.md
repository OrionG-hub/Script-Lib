# shlink

Cloudflare Worker 代理 Gitea Raw 文件。通过 Telegram 私聊发送普通网址或 Gitea 文件链接，Bot 使用 Shlink 生成短链并引用原消息回复。无需 D1、KV 或 R2。

## 使用方式

每条消息可发送一个或多个完整的 HTTP/HTTPS 链接（每行一条，最多 5 条）。普通网址保留原查询参数和片段。支持以下指令：

- `/short 名称 链接`：创建自定义短链。直接发送网址时，Bot 会列出为该网址创建的所有自定义短链，每行一条；没有自定义短链时，复用已有自动短链或由 Shlink 分配短码。
- `/info [短码或短链]`：查看短链指向目标（私库自动脱敏隐藏 `token`）、当前 `proxyMode` 跳转模式、访问次数与创建时间（支持回复短链消息免输参数）。
- `/proxy [短码或短链]`、`/redirect [短码或短链]`、`/auto [短码或短链]`：切换短链的 `proxyMode`（反代不跳转 / 直接跳转 / 自动），支持直接回复短链消息发送命令。
- `/mode [短码或短链] [auto|proxy|redirect]`：切换或翻转短链跳转模式（仅发送 `/mode` 回复短链消息时自动在 `proxy` 与 `redirect` 间切换）。
- `/update 短码或短链 新链接`：更新已有短链的目标地址（支持 Gitea/Raw 链接自动携带私库 Token 与普通网址）；支持多行批量更新（每行一条 `短码 新链接`，单次最多 5 条）。
- `/update all`：扫描 Shlink 中所有私库短链，一次完整地将全部旧 Token 批量更新为当前 `TOKEN`（已是最新会自动跳过）。
- `/del [短码或短链]`：删除指定短链（支持回复短链消息免输参数）。

生成或更新短链前会自动检查目标可达性：
- Gitea / Raw 文件链接会先通过 Gitea Raw API（`Range: bytes=0-0`）确认文件存在，文件不存在时直接拦截，不创建或更新短链。
- 普通外部网址会先发起 `HEAD` 探测（若被目标拒绝则自动降级为 `GET Range: bytes=0-0`），内置 SSRF 防护（拦截初始地址及所有重定向跳转中的内网/回环/本地/元数据地址与内部服务域名），并兼容 `401` / `403` / `429` 及 Cloudflare Challenge 页面以避免误报。

配置的 Gitea 和 Raw 代理站点支持以下文件链接：

```text
https://git.example.com/owner/repository/src/branch/main/config.yaml
https://git.example.com/owner/repository/src/branch/feature/foo/config.yaml
https://git.example.com/owner/repository/raw/branch/main/config.yaml
https://git.example.com/owner/repository/src/tag/v1.0/config.yaml
https://git.example.com/owner/repository/src/commit/abc1234/config.yaml
https://raw.example.com/repository/config.yaml
https://raw.example.com/repository/config.yaml?ref=feature%2Ffoo
```

公开 Gitea / Raw 文件使用去掉最后一个扩展名的文件名作为短码，例如 `Clash.yaml` → `https://go.example.com/Clash`；私库默认由 Shlink 生成随机短码，避免通过文件名枚举私库链接。大小写保留，空格转为连字符。相同目标复用已有短链；原随机短链继续有效。

名称被其他目标占用时，Bot 提示冲突，不覆盖、不自动加序号。可发送 `/short MyClash 链接` 指定自定义名称（私库也支持显式指定）；之后单独发送该文件的 Gitea 或 Raw 链接也会返回已指定的短链。名称支持 1–128 个中英文、数字、点、下划线或连字符，不能是 `.` 或 `..`。

公开文件短链使用 `gitea-raw` 和 `gitea-raw-named` 标签，私库自动短链使用 `gitea-raw` 和 `gitea-raw-private-auto` 标签。Bot 先查询同目标的已有短链，再按需创建或复用；不会删除或覆盖旧短链。

Gitea 原链接与对应的 Cloudflare Raw 代理链接会使用相同目标，复用已有短链；没有记录时才创建。代理链接保留 `ref`，默认分支的显式 `ref` 会省略，输入中的 Token、其他查询参数和片段不沿用；私库统一使用配置中的 TOKEN。

- 默认分支：`https://raw.example.com/repository/config.yaml`。
- 其他分支：`https://raw.example.com/repository/config.yaml?ref=feature%2Ffoo`。
- 标签：`?ref=refs%2Ftags%2Fv1.0`，避免与同名分支混淆。
- 提交：`?ref=abc1234`。

默认分支链接跟随仓库当前默认分支；其他分支链接跟随该分支最新内容。需要固定文件版本时发送提交链接。

## 通过 Cloudflare Git 自动部署

1. 将本项目提交到你自己的 Git 仓库。
2. Cloudflare Dashboard → Workers & Pages → 创建 Worker → 导入仓库（Workers Builds，非 Pages）。
3. 设置：

   | 配置 | 值 |
   | --- | --- |
   | 项目根目录 / Root directory | `workers/shlink` |
   | Worker 名称 | `shlink`，与 `wrangler.toml` 一致 |
   | 构建命令 | 留空；依赖由平台安装 |
   | 部署命令 | `npm run deploy` |
   | Node.js | 22.13 或更高，推荐 22 LTS |

4. 首次部署后，在 **Worker 运行时设置 → Variables and Secrets** 配置下表内容。构建环境变量不能代替 Worker 运行时变量。
5. 绑定自定义域名（可选），将 `RAW_BASE_URL` 设置为最终访问域名；也可使用 `https://shlink.<账号>.workers.dev`。
6. 保存配置并重新部署，注册 Telegram Webhook。之后向连接的生产分支提交代码即可自动部署。

`keep_vars = true` 保留 Dashboard 设置的普通变量；Secret 由 Cloudflare 独立保存。配置文件不包含真实域名、账号或凭据。

### 普通变量

| 名称 | 示例 / 说明 |
| --- | --- |
| `GITEA_URL` | `https://git.example.com`，支持 `/gitea` 等安装子路径 |
| `GITEA_OWNER` | 仓库所有者，只暴露一个用户或组织 |
| `ALLOWED_REPOSITORIES` | JSON 数组，例如 `["configs","scripts"]`，精确匹配 |
| `PRIVATE_REPOSITORIES` | （可选）已知私库 JSON 数组；命中的仓库跳过匿名试探，直接使用 `GITEA_TOKEN` 查询以减少一次 RTT |
| `REPOSITORY_INFO_TTL` | （可选）仓库元信息实例缓存 TTL（秒），默认 `60`，上限 `300`，设为 `0` 禁用缓存 |
| `RAW_BASE_URL` | `https://raw.example.com`，不带路径或查询参数，必须指向这个 Worker |
| `ALLOWED_TELEGRAM_USER_IDS` | `123456789,987654321`，Telegram 数字用户 ID，非用户名 |
| `SHLINK_API_URL` | `https://go.example.com`，Shlink 根地址，支持安装子路径 |

### Secrets

| 名称 | 说明 |
| --- | --- |
| `TOKEN` | **原 Raw Worker 的访问 Token**；私库访问必需 |
| `TOKEN_PREVIOUS` | （可选）旧 Raw Token，用于平滑轮换；鉴权同时接受新旧值，新建短链只写入新 `TOKEN` |
| `GITEA_TOKEN` | Gitea 仅读取仓库的 Token；代理私库必需，公开仓库不使用 |
| `TELEGRAM_BOT_TOKEN` | BotFather 生成的 Bot Token |
| `TELEGRAM_WEBHOOK_SECRET` | 自行生成，1～256 位字母、数字、下划线或连字符 |
| `SHLINK_API_KEY` | Shlink API Key，需有创建短链权限 |

所有服务地址均要求 HTTPS。对上游请求禁止跟随重定向，避免凭据被转发；请填写最终地址。Gitea 使用支持 Raw API `ref` 参数与 branches/tags API 的版本；已按当前 Gitea API 核对，旧版本请先验证。

### 注册 Telegram Webhook

在本地终端设置环境变量后执行（命令不会把值直接写入命令历史）：

```bash
export RAW_BASE_URL='https://raw.example.com'
read -rs TELEGRAM_BOT_TOKEN
read -rs TELEGRAM_WEBHOOK_SECRET
export TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET
python3 - <<'PY'
import json, os, urllib.request
url = 'https://api.telegram.org/bot' + os.environ['TELEGRAM_BOT_TOKEN'] + '/setWebhook'
data = json.dumps({
    'url': os.environ['RAW_BASE_URL'].rstrip('/') + '/webhook',
    'secret_token': os.environ['TELEGRAM_WEBHOOK_SECRET'],
    'allowed_updates': ['message'],
}).encode()
try:
    request = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=15) as response:
        result = json.load(response)
    print('Webhook registered' if result.get('ok') else 'Webhook registration failed')
except Exception:
    raise SystemExit('Webhook registration failed; check configuration and network')
PY
```

两个 `read` 提示处依次粘贴 Bot Token 和 Webhook secret 并回车；输入不回显。只需首次部署、修改域名或更换 secret 后重新注册。生产 Worker 与预览 Worker 应使用不同 Bot，避免覆盖同一个 Webhook。

访问根路径返回 `shlink OK` 可确认 Worker 可达。再用白名单账号私聊 Bot，发送 `/start` 和一个文件地址完成真实联调。

## 私库访问：沿用 Raw TOKEN

**私库短链自动携带配置中的 Raw TOKEN，默认使用随机短码，无需手动追加参数。** Bot 将 `token` 写入 Shlink 保存的 Raw 目标地址，回复保持为简洁短链；分支、标签和提交信息仍保留。公开仓库目标不附加 Token，输入链接中的查询参数不会被沿用。

已有不带 Token 的旧短链不会自动修改，请重新发送文件链接或使用 `/update` 更新。更换 `TOKEN` 时可将旧值暂存到 `TOKEN_PREVIOUS`，再发送 `/update all` 一键刷新所有私库短链，完成后移除 `TOKEN_PREVIOUS` 即可。

也可以直接访问 Raw，使用 `Authorization: Bearer <TOKEN>`。注意多数 HTTP 客户端跨域跳转时会移除 Authorization；使用请求头鉴权时，先取得 Shlink 的 `Location`，确认它属于自己的 Raw 域名，再向该 Raw 地址发送 Bearer 请求。不要为方便跳转而向任意域名转发凭据。

私库短链包含访问权限，只分享给有权访问的人；目标中的 Token 会保存在 Shlink 中，也可能进入浏览器历史和代理日志。项目关闭 Worker 自动 invocation 日志，并且不自行记录完整 URL 或凭据。

## 路由与缓存

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/` | GET / HEAD | 健康检查 |
| `/webhook` | POST | 校验 Webhook secret，仅处理白名单用户私聊 |
| `/{repository}/{path}` | GET / HEAD / OPTIONS | Raw 代理；可选 `ref`、`token` 参数 |

- 默认每次 Raw 请求先匿名查询仓库信息，仅匿名无法访问时才尝试 Gitea Token；配置了 `PRIVATE_REPOSITORIES` 的仓库则直接带 Token 查询以减少一次 RTT。
- 公共文件缓存 60 秒（支持 `GET` 与 `HEAD` 命中），按上游实例、所有者、仓库、完整文件路径与 ref 隔离；支持 `If-None-Match` / `If-Modified-Since` 条件请求返回 `304`。
- 仓库元信息（是否私有、默认分支）在 Worker 实例内按短 TTL 缓存（默认 60 秒，可通过 `REPOSITORY_INFO_TTL` 调整，`0` 禁用），并对并发冷请求去重；私库仍每次校验 `TOKEN` 且不使用公共缓存，返回 `private, no-store`。
- Range 请求透传并绕过缓存；HEAD 不返回正文。不会转发客户端 Authorization 给 Gitea。
- 默认公开 CORS，私库仍受 Token 保护。
- 同一个 TOKEN 可访问白名单内全部私库，不提供每个文件独立权限。

## 本地开发与验证

```bash
cd workers/shlink
npm ci
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars 后启动
npm run dev
```

`.dev.vars`、`.wrangler/` 已忽略，不要把真实凭据提交到仓库。

```bash
npm test
npm run test:integration
npm run test:coverage
npm run check
```

单元测试与集成测试使用 Node.js 22.13+。集成测试执行实际 Worker 入口及转换流程，模拟外部 Gitea、Telegram、Shlink 与 Cache API，不会向真实 Telegram 发送消息。覆盖率门槛：行 85%、函数 90%、分支 75%。`check` 运行 Wrangler dry-run，仅验证配置与打包，不发布。

真实环境仍需验证 Gitea Token 权限、带斜杠分支解析、Shlink 参数转发和 Telegram Webhook。

## 使用边界

每条消息支持单条或按行批量（最多 5 条）链接；不上传文件，不创建仓库，不展开任意第三方短链。默认分支链接零额外探测；非默认带斜杠分支按最长存在的分支名分批并发探测（最多 20 段），过深路径请改用提交链接。

Webhook 验签并校验白名单后立即返回 `200 OK`，通过 `ctx.waitUntil` 异步完成 Gitea/Shlink/Telegram 调用（Telegram 发送失败时自动重试 1 次），避免慢响应触发 Telegram 重复投递；单次外部请求超时 15 秒。Shlink 创建失败会提示错误，不返回伪造短链。

Gitea Raw API 返回 Git blob 内容，Git LFS 文件可能是指针文件。本项目未增加 LFS 下载流程。
