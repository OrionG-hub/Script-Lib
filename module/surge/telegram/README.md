# Telegram 跳转

Surge 模块，用于把 `t.me` 和 `telegram.me` 链接重定向到指定 Telegram 客户端。

## 安装

在 Surge 中通过模块 URL 添加：

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/telegram/Telegram302.sgmodule
```

启用模块后按需修改参数 `CLIENT`。

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `CLIENT` | `Regram` | 目标客户端名称（不区分大小写）。选择 `Telegram` 或填写未支持的名称时保持原链接，不重定向。 |

支持的客户端：

- `Telegram`
- `Regram`
- `Nagram`（使用 `tg://`，与官方客户端共用 scheme）
- `Swiftgram`
- `Turrit`
- `iMe`
- `Nicegram`
- `Lingogram`

## 支持的链接

- 用户、频道、群组与 Bot：`https://t.me/name`、`https://t.me/bot?start=xxx`、`https://t.me/bot/app?startapp=xxx`
- 公开帖子与话题：`https://t.me/name/123`、`https://t.me/name/12/123`、`https://t.me/s/name/123`
- 私有群组/频道帖子：`https://t.me/c/1234567890/123`、`https://t.me/c/1234567890/12/123`
- 邀请链接：`https://t.me/+invite`、`https://t.me/joinchat/invite`
- 贴纸、表情、文件夹、主题、语言包：`addstickers`、`addemoji`、`addlist`、`addtheme`、`setlanguage`
- 代理链接：`https://t.me/proxy?...`、`https://t.me/socks?...`
- 分享链接：`https://t.me/share/url?url=...&text=...`

## MITM

模块会追加以下主机名：

```text
t.me, telegram.me
```

如果 Surge 未生效，检查 MITM、证书信任和模块是否启用。
