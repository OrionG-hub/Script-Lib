# 微信去广告

Surge 模块，合并上游 `Choler` / `NobyDa`、`RuCu6` 与可莉（`QingRex/LoonKissSurge`）规则，**配套 JS 脚本镜像托管在本仓库中**，重点清理：

- **公众号文章**：文中广告、底部广告、CPS 带货返佣卡片、底部瀑布流推荐（`masonryfeed`）、相关阅读/相关搜索、广告及搜索词上报（`searchkeywordreport`）
- **扩展响应净化**：对 `/mp/getappmsgext` 进行 JSON 字段级去广告清理（保留阅读量/点赞数等交互数据）
- **微信核心广告域名与遥测**：阻断 `wxs.qq.com`、`wxsnsdy*`、`wxsmsdy.video.qq.com`、`wetelemetry.weixin.qq.com`、微信 HTTPDNS 与 `mp.weixin.qq.com` QUIC 回退

> 注：微信朋友圈信息流走私有 `mmtls` 加密通道，网络层模块无法对单条朋友圈动态解包剔除广告；建议在微信客户端同时开启**青少年模式**并关闭个性化广告以进一步减少朋友圈广告。

## 安装

在 Surge 中通过模块 URL 添加（需开启 `mp.weixin.qq.com` MitM 并信任 CA 证书）：

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/wechat/WeChat-Remove-Ads.sgmodule
```

## 自动更新机制

- **本地托管**：配套脚本位于 `module/surge/wechat/js/wechat-ad.js`，Surge 端直接拉取本仓库地址。
- **每日同步**：GitHub Actions（`.github/workflows/sync-wechat-module.yml`）每日定时运行 `.github/scripts/sync-wechat-module.py`，从上游 `QingRex/LoonKissSurge` 与 `NobyDa/Script` 自动同步最新规则与脚本字段并提交更新。
