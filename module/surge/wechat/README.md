# 微信去广告

Surge 模块，合并 `Choler` / `NobyDa`、`RuCu6` 与 `QingRex/LoonKissSurge` 规则，清理公众号文章广告与微信/小程序广告域名及遥测。

- **公众号文章**：文中/底部广告、CPS 带货、瀑布流推荐、相关阅读/搜索及扩展字段净化
- **广告与遥测拦截**：`wxs.qq.com`、`wxsnsdy*`、`wxsmsdy.video.qq.com`、`wetelemetry.weixin.qq.com` 及 `mp.weixin.qq.com` QUIC 回退

## 安装

- **Surge / Egern**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/wechat/WeChat-Remove-Ads.sgmodule`
- **Loon**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/loon/wechat/WeChat-Remove-Ads.plugin`
- **Stash**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/stash/wechat/WeChat-Remove-Ads.stoverride`
- **Shadowrocket**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/shadowrocket/wechat/WeChat-Remove-Ads.module`

> 每日通过 GitHub Actions 自动同步上游规则与脚本。
