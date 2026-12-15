# IPPure 纯净度检测

Surge 面板模块，基于 IPPure 官方接口（`https://my.ippure.com/v1/info`）展示当前出口 IP 的纯净度与网络属性。

## 安装

在 Surge 中通过模块 URL 添加：

```text
https://raw.githubusercontent.com/OrionCai/Orion-Script-Lib/refs/heads/master/module/surge/ippure/IPPure.sgmodule
```

## 展示内容

- **IP**：当前出口 IP 地址
- **位置**：国旗、国家与城市
- **ASN**：自治系统编号与归属组织
- **属性**：`住宅 IP` / `机房 IP`、`原生 IP` / `广播 IP`
- **风险**：IPPure `fraudScore` 评分与风险等级（自动匹配图标与颜色）
- **时区**（可选）：通过模块参数开启

## 参数说明

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `TITLE` | `IPPure 纯净度` | 面板标题 |
| `TIMEOUT` | `8` | 接口请求超时时间（秒） |
| `SHOW_TIMEZONE` | `0` | 是否显示时区（`1` 显示，`0` 隐藏） |
