# IPPure 纯净度检测

Surge 面板模块，基于 IPPure 接口（`https://my.ippure.com/v1/info`）展示出口 IP 纯净度与网络属性。

## 安装

- **Surge / Egern**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/ippure/IPPure.sgmodule`
- **Loon**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/loon/ippure/IPPure.plugin`
- **Stash**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/stash/ippure/IPPure.stoverride`
- **Shadowrocket**：`https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/shadowrocket/ippure/IPPure.module`

## 展示内容

- **IP**：出口 IP 与简明属性标签
- **节点**：当前请求命中的 Surge 出口节点名称
- **位置**：国旗、国家与城市/地区
- **ASN**：自治系统编号与归属组织
- **属性**：`住宅 IP` / `机房 IP`、`原生 IP` / `广播 IP`
- **风险**：`fraudScore` 评分与风险等级
- **时区**（可选）：通过 `SHOW_TIMEZONE` 开启

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `TITLE` | `IPPure` | 面板标题 |
| `TIMEOUT` | `8` | 超时秒数（2–14） |
| `SHOW_TIMEZONE` | `0` | 显示时区（`1` 开 / `0` 关） |
