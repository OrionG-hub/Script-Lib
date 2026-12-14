# WeChat 直连规则集

每日自动从活跃上游（`v2fly/domain-list-community` 与 `Loyalsoldier/surge-rules`）同步生成的纯域名规则集，兼容 **Surge / Loon / Shadowrocket / Egern / Clash (Mihomo) / Stash**：

- 完整覆盖微信与海外 **WeChat** 核心域名（`wechat.com`、`servicewechat.com`、`wechatpay.cn`、`wechatpay.com`、`wechatlegal.net`、`wechatos.net`、`weixinsxy.com`、`tenpay.com`、`weixin.com`、`qpic.cn`、`qlogo.cn` 等）
- 剔除 `blackmatrix7` 遗留的 233 条低效 IP 关键词与纯数字 IP 段
- 自动过滤 `Sukka` 广告拦截库已覆盖的微信广告/上报域名，避免规则冲突
- 仅包含 `DOMAIN` 与 `DOMAIN-SUFFIX`（非 IP 规则），不会提前触发本地 DNS 解析

## 规则地址

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/wechat/WeChat.list
```
