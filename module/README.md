# 自维护模块总览

本目录集中存放多客户端代理模块，按模块名称分目录维护，每个模块下按客户端类型分目录存放，脚本统一托管在 `module/<模块>/surge/js/` 下，Loon / Stash / Shadowrocket 版本由 Surge 模块同步生成。

## 目录与同步机制

| 客户端 | 目录 | 文件格式 | 说明 |
| --- | --- | --- | --- |
| **Surge / Egern** | `<模块>/surge/` | `.sgmodule` | 主维护目录，内含配套脚本 `js/` |
| **Loon** | `<模块>/loon/` | `.plugin` | 与 Surge 同步生成 |
| **Stash** | `<模块>/stash/` | `.stoverride` | 与 Surge 同步生成 |
| **Shadowrocket** | `<模块>/shadowrocket/` | `.module` | 与 Surge 同步生成 |

> 高德去广告（`amap`）与微信去广告（`wechat`）每日通过 GitHub Actions 自动同步上游规则与脚本。
>
> 一键安装说明：点击「一键安装」可直接唤起对应客户端（Loon / Stash 使用官方跳转页，Surge / Egern / Shadowrocket 通过本仓库 GitHub Pages 跳转页唤起）；也可右键/长按「原始链接」复制地址在客户端内手动导入。

## 模块列表

| 模块 | 目录标识 | 功能简介 | 自动同步 |
| --- | --- | --- | --- |
| [高德去广告](#高德去广告amap) | `amap` | 清理高德我的/打车/首页与附近广告（保留订单卡片） | 是（每日） |
| [微信去广告](#微信去广告wechat) | `wechat` | 清理公众号文章广告及微信/小程序广告域名与遥测 | 是（每日） |
| [IPPure 纯净度检测](#ippure-纯净度检测ippure) | `ippure` | 面板展示出口 IP 纯净度、节点、位置、ASN 与风险评分 | 否 |
| [iReloc Anti-Snapback](#ireloc-anti-snapbackireloc) | `ireloc` | 拦截 Apple `gs-loc` 定位校验域名，防止虚拟定位回弹 | 否 |
| [Telegram 跳转](#telegram-跳转telegram) | `telegram` | 将 `t.me` / `telegram.me` / `telegram.dog` 重定向到指定客户端 | 否 |
| [谷歌中国重定向](#谷歌中国重定向google) | `google` | 将 `g.cn` / `google.cn` 307 重定向至 `www.google.com` | 否 |

---

## 高德去广告（`amap`）

合并 `ddgksf2013` 与 `QingRex/LoonKissSurge` 规则并本地托管配套脚本，重点清理：

- **我的页面**：猜你喜欢、达人任务与推广卡片（保留订单卡片）
- **打车页面**：活动专区、半价任务卡、推荐弹窗及角标
- **首页 / 附近**：开屏广告、底部信息流、附近推荐、悬浮入口及红点

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [Amap-Remove-Ads.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/surge/Amap-Remove-Ads.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Famap%2Fsurge%2FAmap-Remove-Ads.sgmodule) |
| **Egern** | [Amap-Remove-Ads.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/surge/Amap-Remove-Ads.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=%E9%AB%98%E5%BE%B7%E5%8E%BB%E5%B9%BF%E5%91%8A&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Famap%2Fsurge%2FAmap-Remove-Ads.sgmodule) |
| **Loon** | [Amap-Remove-Ads.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/loon/Amap-Remove-Ads.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Famap%2Floon%2FAmap-Remove-Ads.plugin) |
| **Stash** | [Amap-Remove-Ads.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/stash/Amap-Remove-Ads.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/stash/Amap-Remove-Ads.stoverride) |
| **Shadowrocket** | [Amap-Remove-Ads.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/amap/shadowrocket/Amap-Remove-Ads.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Famap%2Fshadowrocket%2FAmap-Remove-Ads.module) |

> 每日通过 GitHub Actions 自动同步上游规则与脚本。

---

## 微信去广告（`wechat`）

合并 `Choler` / `NobyDa`、`RuCu6` 与 `QingRex/LoonKissSurge` 规则，清理公众号文章广告与微信/小程序广告域名及遥测：

- **公众号文章**：文中/底部广告、CPS 带货、瀑布流推荐、相关阅读/搜索及扩展字段净化
- **广告与遥测拦截**：`wxs.qq.com`、`wxsnsdy*`、`wxsmsdy.video.qq.com`、`wetelemetry.weixin.qq.com` 及 `mp.weixin.qq.com` QUIC 回退

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [WeChat-Remove-Ads.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/surge/WeChat-Remove-Ads.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fwechat%2Fsurge%2FWeChat-Remove-Ads.sgmodule) |
| **Egern** | [WeChat-Remove-Ads.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/surge/WeChat-Remove-Ads.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=%E5%BE%AE%E4%BF%A1%E5%8E%BB%E5%B9%BF%E5%91%8A&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fwechat%2Fsurge%2FWeChat-Remove-Ads.sgmodule) |
| **Loon** | [WeChat-Remove-Ads.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/loon/WeChat-Remove-Ads.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fwechat%2Floon%2FWeChat-Remove-Ads.plugin) |
| **Stash** | [WeChat-Remove-Ads.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/stash/WeChat-Remove-Ads.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/stash/WeChat-Remove-Ads.stoverride) |
| **Shadowrocket** | [WeChat-Remove-Ads.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/wechat/shadowrocket/WeChat-Remove-Ads.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fwechat%2Fshadowrocket%2FWeChat-Remove-Ads.module) |

> 每日通过 GitHub Actions 自动同步上游规则与脚本。

---

## IPPure 纯净度检测（`ippure`）

面板模块，基于 IPPure 接口（`https://my.ippure.com/v1/info`）展示出口 IP 纯净度与网络属性。

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [IPPure.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/surge/IPPure.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fippure%2Fsurge%2FIPPure.sgmodule) |
| **Egern** | [IPPure.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/surge/IPPure.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=IPPure%20%E7%BA%AF%E5%87%80%E5%BA%A6%E6%A3%80%E6%B5%8B&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fippure%2Fsurge%2FIPPure.sgmodule) |
| **Loon** | [IPPure.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/loon/IPPure.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fippure%2Floon%2FIPPure.plugin) |
| **Stash** | [IPPure.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/stash/IPPure.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/stash/IPPure.stoverride) |
| **Shadowrocket** | [IPPure.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ippure/shadowrocket/IPPure.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fippure%2Fshadowrocket%2FIPPure.module) |

### 展示内容

- **IP**：出口 IP 与简明属性标签
- **节点**：当前请求命中的出口节点名称
- **位置**：国旗、国家与城市/地区
- **ASN**：自治系统编号与归属组织
- **属性**：`住宅 IP` / `机房 IP`、`原生 IP` / `广播 IP`
- **风险**：`fraudScore` 评分与风险等级
- **时区**（可选）：通过 `SHOW_TIMEZONE` 开启

### 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `TITLE` | `IPPure` | 面板标题 |
| `TIMEOUT` | `8` | 超时秒数（2–14） |
| `SHOW_TIMEZONE` | `0` | 显示时区（`1` 开 / `0` 关） |

---

## iReloc Anti-Snapback（`ireloc`）

拦截 Apple Wi-Fi/基站定位校验域名（`gs-loc`），防止远距离虚拟定位回弹。

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [iReloc-Anti-Snapback.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/surge/iReloc-Anti-Snapback.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fireloc%2Fsurge%2FiReloc-Anti-Snapback.sgmodule) |
| **Egern** | [iReloc-Anti-Snapback.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/surge/iReloc-Anti-Snapback.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=iReloc%20Anti-Snapback&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fireloc%2Fsurge%2FiReloc-Anti-Snapback.sgmodule) |
| **Loon** | [iReloc-Anti-Snapback.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/loon/iReloc-Anti-Snapback.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fireloc%2Floon%2FiReloc-Anti-Snapback.plugin) |
| **Stash** | [iReloc-Anti-Snapback.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/stash/iReloc-Anti-Snapback.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/stash/iReloc-Anti-Snapback.stoverride) |
| **Shadowrocket** | [iReloc-Anti-Snapback.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/ireloc/shadowrocket/iReloc-Anti-Snapback.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fireloc%2Fshadowrocket%2FiReloc-Anti-Snapback.module) |

### 规则

| 类型 | 匹配 | 策略 |
| --- | --- | --- |
| `DOMAIN-SUFFIX` | `gs-loc.apple.com` | `REJECT` |
| `DOMAIN-SUFFIX` | `gs-loc-cn.apple.com` | `REJECT` |
| `DOMAIN-KEYWORD` | `gs-loc.` / `gs-loc-` | `REJECT` |

---

## Telegram 跳转（`telegram`）

将 `t.me`、`telegram.me`、`telegram.dog` 链接重定向到指定 Telegram 客户端。

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [Telegram302.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/surge/Telegram302.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Ftelegram%2Fsurge%2FTelegram302.sgmodule) |
| **Egern** | [Telegram302.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/surge/Telegram302.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=Telegram302&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Ftelegram%2Fsurge%2FTelegram302.sgmodule) |
| **Loon** | [Telegram302.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/loon/Telegram302.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Ftelegram%2Floon%2FTelegram302.plugin) |
| **Stash** | [Telegram302.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/stash/Telegram302.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/stash/Telegram302.stoverride) |
| **Shadowrocket** | [Telegram302.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/telegram/shadowrocket/Telegram302.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Ftelegram%2Fshadowrocket%2FTelegram302.module) |

### 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `CLIENT` | `Reza` | 目标客户端（不区分大小写），选 `Telegram` 时不重定向 |

支持客户端：`Telegram`、`Reza`、`Nagram`、`Swiftgram`、`Turrit`、`iMe`、`Nicegram`、`Lingogram`

### 支持链接

- 用户/频道/群组/Bot：`t.me/name`、`t.me/bot?start=xxx`、`t.me/bot/app?startapp=xxx`
- 帖子与话题：`t.me/name/123`、`t.me/name/12/123`、`t.me/s/name/123`
- 私有帖子：`t.me/c/1234567890/123`、`t.me/c/1234567890/12/123`
- 邀请/电话/Boost：`t.me/+invite`、`t.me/joinchat/invite`、`t.me/+86138...`、`t.me/boost/name`、`t.me/boost?c=123`
- 贴纸/表情/文件夹/主题/语言包：`addstickers`、`addemoji`、`addlist`、`addtheme`、`setlanguage`
- 代理与分享：`t.me/proxy?...`、`t.me/socks?...`、`t.me/share?url=...`

---

## 谷歌中国重定向（`google`）

将 `g.cn` / `google.cn` 通过 `307` 重定向至 `https://www.google.com`（保留路径与参数）。

### 安装

| 客户端 | 原始链接 | 一键安装 |
| --- | --- | --- |
| **Surge** | [google307.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/surge/google307.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=surge&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fgoogle%2Fsurge%2Fgoogle307.sgmodule) |
| **Egern** | [google307.sgmodule](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/surge/google307.sgmodule) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=egern&name=%E8%B0%B7%E6%AD%8C%E4%B8%AD%E5%9B%BD%E9%87%8D%E5%AE%9A%E5%90%91&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fgoogle%2Fsurge%2Fgoogle307.sgmodule) |
| **Loon** | [google307.plugin](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/loon/google307.plugin) | [一键安装](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fgoogle%2Floon%2Fgoogle307.plugin) |
| **Stash** | [google307.stoverride](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/stash/google307.stoverride) | [一键安装](https://link.stash.ws/install-override/raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/stash/google307.stoverride) |
| **Shadowrocket** | [google307.module](https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/google/shadowrocket/google307.module) | [一键安装](https://oriong-hub.github.io/Script-Lib/install.html?client=shadowrocket&url=https%3A%2F%2Fraw.githubusercontent.com%2FOrionG-hub%2FScript-Lib%2Frefs%2Fheads%2Fmaster%2Fmodule%2Fgoogle%2Fshadowrocket%2Fgoogle307.module) |

### MITM 主机名

`g.cn`、`www.g.cn`、`google.cn`、`www.google.cn`
