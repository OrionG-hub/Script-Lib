# 高德去广告

Surge 模块，合并上游 `ddgksf2013` 与可莉（`QingRex/LoonKissSurge`）规则，**配套 JS 脚本镜像托管在本仓库中**（避免外部站点 UA 限制导致的 `404`），重点清理：

- **我的页面**：猜你喜欢双列信息流、达人任务及推广卡片（保留订单/常用核心卡片）
- **打车页面**：活动专区、领任务半价卡片、推荐弹窗及角标
- **首页 / 探索 / 附近**：开屏广告、底部图文信息流、附近动态推荐、悬浮运营入口及消息红点

## 安装

在 Surge 中通过模块 URL 添加（需开启 `*.amap.com`、`amdc.m.taobao.com` MitM 并信任 CA 证书；由于高德会本地缓存「我的」页面布局，若开启后仍残留，请卸载重装或清空缓存后再打开）：

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/Amap-Remove-Ads.sgmodule
```

## 自动更新机制

- **本地托管**：配套脚本镜像在 `module/surge/amap/js/amap.js`，Surge 端全部请求本仓库直链。
- **每日同步**：GitHub Actions（`.github/workflows/sync-amap-feed-module.yml`）每日定时运行 `.github/scripts/sync-amap-feed-module.py`，从上游 `ddgksf2013` 与 `QingRex/LoonKissSurge` 自动拉取最新规则与脚本并提交更新。
