/**
 * Clean AMap "我的" response: keep MyOrderCard only and strip promo/task/feed fields.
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

if (
  typeof $response === "undefined" &&
  typeof $request !== "undefined" &&
  /\/ws\/faas\/amap-navigation\/task-platform\//i.test($request.url || "")
) {
  $done({
    response: {
      status: 200,
      headers: { "Content-Type": "application/json" },
      body: '{"code":1,"message":"Successful.","result":true,"data":{}}',
    },
  });
} else {
  const body = typeof $response !== "undefined" ? $response.body : "";
  if (!body) {
    $done({});
  } else {
    try {
      const obj = JSON.parse(body);
      const data = obj && obj.data;
      let changed = false;

      if (data && typeof data === "object") {
        for (const key of PROMO_KEYS) {
          if (Object.prototype.hasOwnProperty.call(data, key)) {
            delete data[key];
            changed = true;
          }
        }
        if (data.cardList && typeof data.cardList === "object") {
          const values = Array.isArray(data.cardList) ? data.cardList : Object.values(data.cardList);
          const kept = values.filter(
            (card) => card && typeof card === "object" && card.dataType === "MyOrderCard"
          );
          if (!Array.isArray(data.cardList) || kept.length !== data.cardList.length) {
            data.cardList = kept;
            changed = true;
          }
        }
      }

      $done(changed ? { body: JSON.stringify(obj) } : {});
    } catch (_) {
      $done({});
    }
  }
}
