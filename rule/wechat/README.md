# WeChat 直连规则集

每日自动从活跃上游（`v2fly/domain-list-community` 与 `Loyalsoldier/surge-rules`）同步生成的微信与海外 WeChat 规则集，按非 IP 与 IP 分离设计：

## 1. 纯域名规则（全平台通用，推荐）

- **文件**：`rule/wechat/WeChat.list`
- **适用客户端**：Surge / Loon / Shadowrocket / Egern / Clash (Mihomo) / Stash
- **说明**：仅包含 `DOMAIN` 与 `DOMAIN-SUFFIX`（不耦合去广告规则，补全视频号与 `weixin.qq.com.cn`，不含低效 IP 关键词），放在非 IP 域名直连段即可（去广告 `REJECT` 规则排在其上方时仍会优先拦截广告域），不会提前触发本地 DNS 解析。

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/wechat/WeChat.list
```

## 2. 独立 IP / ASN 规则（无 `china_ip` 时选用）

- **文件**：`rule/wechat/WeChat-IP.list`
- **适用场景**：如果你的配置**没有**引入 `china_ip` / `china_ip_ipv6` / `GEOIP,CN`，可将此规则放到 **IP 规则段**，覆盖微信裸 IP（`mmtls`）连接。已将旧版 233 条 `/24` IP 关键词规范化合并为标准 `IP-CIDR` / `IP-CIDR6` 与 `IP-ASN`（均带 `no-resolve`）。

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/wechat/WeChat-IP.list
```
