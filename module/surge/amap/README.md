# 高德去广告

Surge 模块，从上游 `ddgksf2013` 高德净化规则中仅提取与**朋友圈式动态、附近推荐、首页底部信息流及社交推送**相关的规则，配套 JS 脚本同步托管在本仓库中，保留正常的地图导航、搜索、打车、我的等基础功能。

## 安装

在 Surge 中通过模块 URL 添加（需开启 MitM 并信任 CA 证书）：

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/Amap-Remove-Ads.sgmodule
```

## 自动更新机制

- **本地托管**：配套脚本镜像在 `module/surge/amap/js/amap.js`，避免外部图床/脚本站 UA 拦截或 404。
- **每日同步**：GitHub Actions（`.github/workflows/sync-amap-feed-module.yml`）每日定时运行 `.github/scripts/sync-amap-feed-module.py`，从上游 `ddgksf2013/Rewrite` 与 `ddgksf2013/Scripts` 自动同步变更的接口正则与脚本并提交更新。

## 拦截范围

| 类型 | 目标接口 | 作用 |
| --- | --- | --- |
| `Map Local` | `/v\d/ai_rec/` | 屏蔽首页底部 AI 图文信息流 |
| `Map Local` | `ws/shield/scene/recommend` | 屏蔽场景推荐流 |
| `Script` | `ws/shield/search/nearbyrec_smart` | 净化「附近」页面动态推荐流 |
| `Script` | `ws/faas/amap-navigation/main-page` | 过滤首页动态卡片（保留常用地点等核心卡片） |
| `Script` | `ws/shield/frogserver/aocs/updatable` | 过滤首页右中/悬浮运营入口 |
| `Script` | `ws/msgbox/pull` | 过滤顶部及社交消息动态推送 |
| `Script` | `ws/message/notice/list` | 屏蔽底部 Tab 角标红点通知 |
