# TestFlight 无 BoxJS 测试模块

通过 Surge 模块参数配置，默认地区 US；不读取已有 BoxJS 设置，不保存账号令牌，强制关闭多账户。

## 本地导入

1. 停用其他 TestFlight 改写模块，避免同一请求重复处理。
2. 把 `TestFlight.request.js`、`TestFlight.response.js` 放到 Surge 当前配置文件所在目录。模块使用这两个本地文件名作为 `script-path`；若存放于其他目录，请将两处路径改为实际位置。
3. 导入 `TestFlight-NoBoxJS.sgmodule`，按需调整参数。
4. 开启脚本、MITM，安装并信任 Surge MITM 证书，然后彻底退出并重新打开 TestFlight。

这是本地测试包，未发布远端脚本地址。iOS 可通过 Surge 的配置目录文件管理或 iCloud 配置目录放置 JS 文件；仅导入 sgmodule、缺少配套脚本时不能运行。建议首次测试将 `LogLevel` 设为 `INFO`，在请求记录中确认脚本执行；分享日志前删除账号、会话与令牌信息。

## 参数

| 参数 | 默认值 | 行为 |
| --- | --- | --- |
| `CountryCode` | `US` | 登录及安装接口共用目标地区；`AUTO` 不改写地区。沿用上游完整 Storefront 表。 |
| `Universal` | `true` | 沿用上游 iOS 和兼容 Apple Silicon 的构建兼容性改写。 |
| `AlwaysShowInstall` | `false` | 将邀请响应的 `FULL` 改为 `OPEN` 并显示安装选项；不保证服务端接受。 |
| `MergeNotifications` | `false` | 将当前平台邮件通知开关同步到 iOS、macOS、tvOS、visionOS。 |
| `LogLevel` | `WARN` | `OFF/ERROR/WARN/INFO/DEBUG/ALL`。 |

`MultiAccount` 不再提供，即使手动传入 true 也会强制关闭。无需删除此前的 BoxJS 数据，本模块不会读取或改写它们。

## 合并内容与限制

- `iringo-testflight.sgmodule`、`iringo-testflight-2.sgmodule` 都引用 NSRingo/TestFlight v3.4.0；只保留一套请求、响应处理。
- `testflight-2.sgmodule` 的 jq 规则处于注释中，Surge 不会执行。本测试版将其改为 JS：匹配 `/v\d+/accounts/.+/install` 请求，将 `storefrontId` 写为目标地区 Storefront 加 `-19,29`，默认 `143441-19,29`。
- 保留原版登录、构建安装接口的地区处理、通用应用、安装按钮、邮件通知与安装包下载域名 `skip-proxy` 设置。
- 移除读取 iRingo 本地 Settings/Caches 的代码；初始化时强制关闭多账户，并修正上游 `Testflight` 默认配置键与 `TestFlight` 调用不一致的问题。其余压缩 bundle 尽量保持原样，包括未调用的跨平台工具代码。

上游已报告 TestFlight 的 MITM 与鉴权限制。本模块只提供可测试的改写逻辑，不保证绕过当前服务端限制、恢复多账户、加入已满测试或安装本身不兼容的应用。自动化测试使用模拟 Surge 环境，尚未验证真实设备、TLS 拦截或 Apple 服务端响应。

## 验证

需要 Node.js 22，无额外 npm 依赖。

```sh
node --test module/surge/testflight/tests/unit.test.cjs
node --test module/surge/testflight/tests/integration.test.cjs
node --test --experimental-test-coverage --test-coverage-include='**/TestFlight.*.js' module/surge/testflight/tests/*.test.cjs
```

集成测试解析模块参数、匹配规则和本地脚本路径，再执行脚本；不访问 Apple。覆盖率包含上游保留的跨平台通用工具，不能视作真实设备验证。

## 来源与许可

- 上游：<https://github.com/NSRingo/TestFlight/releases/tag/v3.4.0>
- 原作者：VirgilClyne 及 NSRingo/TestFlight 贡献者。
- 基础 bundle 下载地址：`https://github.com/NSRingo/TestFlight/releases/download/v3.4.0/{request,response}.bundle.js`。
- 本地修改日期：2026-11-18；修改点见上文及各脚本头部。
- Apache-2.0，完整许可见 `LICENSE`。

下载的原始 bundle SHA-256：

```text
request: a03f141a5a715e00fc97a07d17d41607b9acec0e68953b0caa7ec5c185965ea9
response: af148b947a0340427ba2df7ad5775b3fe7233462790c66a9096140bb97fe4406
```
