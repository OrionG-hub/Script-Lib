# 高德仅屏蔽动态与信息流

Surge 模块，从上游可莉（RuCu6 / kelv1n1n）高德去广告模块中仅提取与**朋友圈式动态、附近推荐、首页底部信息流及社交推送**相关的规则，保留正常的地图导航、搜索、打车、我的等基础功能。

## 安装

在 Surge 中通过模块 URL 添加（需开启 MitM 并信任 CA 证书）：

```text
https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/Amap-Feed-Block.sgmodule
```

## 自动更新机制

- **脚本层**：`[Script]` 直接引用上游 `https://kelee.one/Resource/JavaScript/Amap/Amap_remove_ads.js`，响应结构微调时 Surge 侧自动拉取最新脚本。
- **规则层**：GitHub Actions（`.github/workflows/sync-amap-feed-module.yml`）每日定时运行 `.github/scripts/sync-amap-feed-module.py`，从上游 `QingRex/LoonKissSurge` 自动同步变更的接口正则并提交更新。

## 拦截范围

| 类型 | 目标接口 | 作用 |
| --- | --- | --- |
| `Map Local` | `ai.amap.com/v1/ai_rec/` | 屏蔽首页底部 AI 图文信息流 |
| `Map Local` | `sns.amap.com/ws/msgbox/pull_mp` | 屏蔽社交动态/消息盒子推送 |
| `Map Local` | `ws/message/notice/list` | 屏蔽底部 Tab 提示角标红点 |
| `Map Local` | `ws/shield/scene/recommend` | 屏蔽场景推荐流 |
| `Script` | `ws/c3frontend/.../af-nearby/nearby` | 净化「附近」页面动态流 |
| `Script` | `ws/shield/search/nearbyrec_smart` | 净化附近智能推荐流 |
| `Script` | `ws/faas/amap-navigation/main-page` | 过滤首页动态卡片（保留常用地点等核心卡片） |
| `Script` | `ws/shield/frogserver/aocs/updatable/1` | 过滤首页悬浮运营入口 |
