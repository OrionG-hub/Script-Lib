# Telegram 跳转

Surge 模块，将 `t.me`、`telegram.me`、`telegram.dog` 链接重定向到指定 Telegram 客户端。

## 安装

- **Surge / Egern**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/telegram/Telegram302.sgmodule`
- **Loon**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/loon/telegram/Telegram302.plugin`
- **Stash**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/stash/telegram/Telegram302.stoverride`
- **Shadowrocket**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/shadowrocket/telegram/Telegram302.module`

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `CLIENT` | `Reza` | 目标客户端（不区分大小写），选 `Telegram` 时不重定向 |

支持客户端：`Telegram`、`Reza`、`Nagram`、`Swiftgram`、`Turrit`、`iMe`、`Nicegram`、`Lingogram`

## 支持链接

- 用户/频道/群组/Bot：`t.me/name`、`t.me/bot?start=xxx`、`t.me/bot/app?startapp=xxx`
- 帖子与话题：`t.me/name/123`、`t.me/name/12/123`、`t.me/s/name/123`
- 私有帖子：`t.me/c/1234567890/123`、`t.me/c/1234567890/12/123`
- 邀请/电话/Boost：`t.me/+invite`、`t.me/joinchat/invite`、`t.me/+86138...`、`t.me/boost/name`、`t.me/boost?c=123`
- 贴纸/表情/文件夹/主题/语言包：`addstickers`、`addemoji`、`addlist`、`addtheme`、`setlanguage`
- 代理与分享：`t.me/proxy?...`、`t.me/socks?...`、`t.me/share?url=...`
