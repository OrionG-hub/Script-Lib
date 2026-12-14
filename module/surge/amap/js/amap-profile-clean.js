// Clean AMap "我的" (profile/index/nodefaas*) response: remove 达人任务, promo cards, and feed blocks.
const PROMO_RE = /达人任务|task-platform|环游记|天天领现金|领现金|打车券|猜你喜欢|任务中心|做任务|成长值|福利中心|免费奶茶|长征/i;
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

function isPromoObject(value) {
  return value && typeof value === "object" && PROMO_RE.test(JSON.stringify(value));
}

function cleanNestedArrays(node) {
  if (!node || typeof node !== "object") return { hadArray: false, hasRemaining: false };
  let hadArray = false;
  let hasRemaining = false;

  for (const key of Object.keys(node)) {
    const val = node[key];
    if (Array.isArray(val) && val.length > 0) {
      hadArray = true;
      const filtered = val.filter((entry) => !isPromoObject(entry));
      node[key] = filtered;
      if (filtered.length > 0) hasRemaining = true;
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const sub = cleanNestedArrays(val);
      if (sub.hadArray) hadArray = true;
      if (sub.hasRemaining) hasRemaining = true;
    }
  }
  return { hadArray, hasRemaining };
}

try {
  const obj = JSON.parse($response.body);
  if (obj && obj.data && typeof obj.data === "object") {
    for (const key of PROMO_KEYS) {
      delete obj.data[key];
    }

    if (obj.data.cardList && typeof obj.data.cardList === "object") {
      const kept = [];
      for (const card of Object.values(obj.data.cardList)) {
        if (!card || typeof card !== "object") continue;
        const dt = card.dataType || "";
        if (dt === "MyOrderCard") {
          kept.push(card);
          continue;
        }
        if (dt === "GdRecommendCard") {
          const stats = cleanNestedArrays(card);
          const allArraysEmptied = stats.hadArray && !stats.hasRemaining;
          if (!allArraysEmptied && !isPromoObject(card)) {
            kept.push(card);
          }
        }
      }
      obj.data.cardList = kept;
    }
  }
  $done({ body: JSON.stringify(obj) });
} catch (_) {
  $done({});
}
