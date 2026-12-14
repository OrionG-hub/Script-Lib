# iReloc Anti-Snapback

Surge 模块，用于拦截 Apple Wi-Fi / 基站定位校验域名（`gs-loc`），在不影响苹果地图正常使用的前提下，减少远距离虚拟定位时的位置回弹。

## 安装

在 Surge 中通过模块 URL 添加：

```text
https://raw.githubusercontent.com/OrionCai/Orion-Script-Lib/refs/heads/master/module/surge/ireloc/iReloc-Anti-Snapback.sgmodule
```

## 规则说明

| 规则类型 | 匹配内容 | 策略 | 说明 |
| --- | --- | --- | --- |
| `DOMAIN-SUFFIX` | `gs-loc.apple.com` | `REJECT` | 拦截 Apple 国际区定位校验域名 |
| `DOMAIN-SUFFIX` | `gs-loc-cn.apple.com` | `REJECT` | 拦截 Apple 中国区定位校验域名 |
| `DOMAIN-KEYWORD` | `gs-loc` | `REJECT` | 兜底拦截相关 `gs-loc` 校验域名及 CNAME 变体 |
