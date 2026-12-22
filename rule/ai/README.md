# AI 分流规则集（Muse / Gemini / ChatGPT / Claude）

每日自动（北京时间 00:30）通过 GitHub Actions 从活跃上游汇总并清洗去重，按**非 IP 域名规则**与**独立 IP/ASN 规则**分离生成，全平台通用（Surge / Clash(Mihomo) / Stash / Loon / Egern / Shadowrocket）。

## 上游来源

- **核心必选**：`v2fly/domain-list-community`、`MetaCubeX/meta-rules-dat`、`VPSDance/ai-proxy-rules`、`openai.com/chatgpt-voice.json`
- **增强参考**：`dler-io/Rules`、`ConnersHua/RuleGo`、`xiaolai/anthropic-claude-surge-rules-set`、`AS9929/surge-rules`、`SukkaW/Surge`（IP），以及历史基线参考 `blackmatrix7/ios_rule_script`、`ACL4SSR/ACL4SSR`
- **清洗策略**：仅保留 `DOMAIN` / `DOMAIN-SUFFIX` / `DOMAIN-KEYWORD`（非 IP 文件）与 `IP-CIDR` / `IP-CIDR6` / `IP-ASN`（IP 文件，统一带 `no-resolve`），剔除宽泛共享第三方域名（如 Stripe、Auth0 根域、Sentry 根域、Cloudflare 公共挑战域、Facebook/Google 主域等），避免非 AI 流量误走家宽节点。

## 分流顺序建议

将四个专属域名规则放在**通用 AI 规则与 Google 规则之前**，两个 IP 规则放在**通用 AI IP 规则之前**，全部指向你的家宽或 AI 专用策略组。

## 规则链接

### 域名规则（非 IP 段）

- **Muse**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/Muse.list`
- **Gemini**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/Gemini.list`
- **ChatGPT**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/ChatGPT.list`
- **Claude**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/Claude.list`

### IP / ASN 规则（IP 段）

- **ChatGPT-IP**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/ChatGPT-IP.list`
- **Claude-IP**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/rule/ai/Claude-IP.list`
