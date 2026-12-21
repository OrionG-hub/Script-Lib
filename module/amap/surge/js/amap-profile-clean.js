/**
 * Clean AMap "我的" response: strip promo/task/feed fields and cards without blanking the page.
 * @author Orion
 */
const PROMO_KEYS = [
  "tipData",
  "darenTask",
  "taskInfo",
  "tasks",
  "feeds",
  "feedList",
  "guessLike",
  "guessYouLike",
  "banner",
  "banners",
];

const CORE_CARD_TYPE_RE =
  /^(?:MyOrderCard|MineOrderCard|OrderCard|CommonTool|PopularTool|Tool|Service|MyService|Favorite|Collect|Footprint|Trip|Car|Vehicle|Asset|Wallet|Setting|Account|User|Profile|Mine|QuickEntry)/i;

const PROMO_CARD_TYPE_RE =
  /(?:^|_)(?:Ad|Ads|Banner|Task|Daren|Activity|Welfare|Promo|Marketing|Operation|Feed|Guess|Nearby|Mall|Shop|Coupon|Cash|Finance|Loan|Credit|Insurance|Game|Live|Signin|Checkin|Discover|RedPacket|PopularActivity)(?:Card|Module|Banner|List|Feed)?$/i;

const PROMO_TEXT_RE =
  /达人任务|task-platform|环游记|天天领现金|领现金|打车券|猜你喜欢|任务中心|做任务|成长值|福利中心|免费奶茶|长征|借钱|信用卡|办卡|贷款|保险|签到领|抽奖|红包雨/i;

function containsPromoText(value) {
  if (typeof value === "string") {
    return PROMO_TEXT_RE.test(value);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (containsPromoText(value[i])) {
        return true;
      }
    }
    return false;
  }
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      continue;
    }
    if (PROMO_TEXT_RE.test(key) || containsPromoText(value[key])) {
      return true;
    }
  }
  return false;
}

function isPromoObject(value) {
  return Boolean(value && typeof value === "object" && containsPromoText(value));
}

function cleanNestedArrays(node) {
  if (!node || typeof node !== "object") {
    return { hadArray: false, hasRemaining: false, modified: false };
  }

  let hadArray = false;
  let hasRemaining = false;
  let modified = false;

  for (const key of Object.keys(node)) {
    const val = node[key];
    if (Array.isArray(val) && val.length > 0) {
      hadArray = true;
      const filtered = val.filter((entry) => !isPromoObject(entry));
      if (filtered.length !== val.length) {
        node[key] = filtered;
        modified = true;
      }
      if (filtered.length > 0) {
        hasRemaining = true;
      }
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const sub = cleanNestedArrays(val);
      if (sub.hadArray) hadArray = true;
      if (sub.hasRemaining) hasRemaining = true;
      if (sub.modified) modified = true;
    }
  }

  return { hadArray, hasRemaining, modified };
}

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
          const isArr = Array.isArray(data.cardList);
          const values = isArr ? data.cardList : Object.values(data.cardList);
          const kept = [];
          let cardModified = false;

          for (const card of values) {
            if (!card || typeof card !== "object") {
              cardModified = true;
              continue;
            }
            const dt = typeof card.dataType === "string" ? card.dataType : "";
            if (CORE_CARD_TYPE_RE.test(dt)) {
              kept.push(card);
              continue;
            }
            if (PROMO_CARD_TYPE_RE.test(dt)) {
              cardModified = true;
              continue;
            }
            const stats = cleanNestedArrays(card);
            if (stats.modified) {
              cardModified = true;
            }
            if ((stats.hadArray && !stats.hasRemaining) || (!stats.hadArray && isPromoObject(card))) {
              cardModified = true;
              continue;
            }
            kept.push(card);
          }

          if (values.length > 0 && kept.length === 0) {
            // Safeguard: never blank out cardList when all cards would be dropped.
          } else if (!isArr || kept.length !== values.length || cardModified) {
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
