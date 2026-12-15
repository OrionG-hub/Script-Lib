# iReloc Anti-Snapback

Surge 模块，拦截 Apple Wi-Fi/基站定位校验域名（`gs-loc`），防止远距离虚拟定位回弹。

## 安装

```text
https://raw.githubusercontent.com/OrionCai/Orion-Script-Lib/refs/heads/master/module/surge/ireloc/iReloc-Anti-Snapback.sgmodule
```

## 规则

| 类型 | 匹配 | 策略 |
| --- | --- | --- |
| `DOMAIN-SUFFIX` | `gs-loc.apple.com` | `REJECT` |
| `DOMAIN-SUFFIX` | `gs-loc-cn.apple.com` | `REJECT` |
| `DOMAIN-KEYWORD` | `gs-loc.` / `gs-loc-` | `REJECT` |
