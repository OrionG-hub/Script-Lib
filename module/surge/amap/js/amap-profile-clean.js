/**
 * Clean AMap "我的" (profile/index/nodefaas*) response: keep core order card only and strip task/promo/feed data.
 * @author Orion
 */
const PROMO_KEYS = [
  "tipData",
  "task",
  "tasks",
  "taskInfo",
  "darenTask",
  "activity",
  "activities",
  "banner",
  "banners",
  "recommend",
  "feeds",
  "feedList",
  "guessLike",
  "guessYouLike",
  "operation",
];

try {
  const obj = JSON.parse($response.body);
  if (obj && obj.data && typeof obj.data === "object") {
    for (const key of PROMO_KEYS) {
      delete obj.data[key];
    }
    if (obj.data.cardList && typeof obj.data.cardList === "object") {
      const kept = Object.values(obj.data.cardList).filter(
        (card) => card && typeof card === "object" && card.dataType === "MyOrderCard"
      );
      obj.data.cardList = kept;
    }
  }
  $done({ body: JSON.stringify(obj) });
} catch (_) {
  $done({});
}
