/**
 * wechat-ad.js: 微信公众号文章响应体去广告净化脚本
 * 自动同步上游 NobyDa/Wechat.js 并扩展清理 getappmsgext 中的广告与带货字段
 * @author NobyDa (Upstream) / Orion
 */

const AD_FIELD_DEFAULTS = {
    "advertisement_num": 0,
    "advertisement_info": [],
    "ad_info": [],
    "insert_ad_info": [],
    "mid_ad_info": [],
    "video_ad_info": []
};

const AD_DELETE_FIELDS = ["cps_product_info", "cps_info", "reward_ad_info", "ad_pos"];
const APPMSGAD_DELETE_FIELDS = ["appid"];

function cleanAdFields(obj, isAppmsgAd) {
    if (!obj || typeof obj !== "object") return false;
    let changed = false;

    for (const [key, fallback] of Object.entries(AD_FIELD_DEFAULTS)) {
        if (Object.prototype.hasOwnProperty.call(obj, key) || isAppmsgAd) {
            const nextVal = Array.isArray(fallback) ? [] : (fallback && typeof fallback === "object" ? {} : fallback);
            if (JSON.stringify(obj[key]) !== JSON.stringify(nextVal)) {
                obj[key] = nextVal;
                changed = true;
            }
        }
    }

    for (const key of AD_DELETE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            delete obj[key];
            changed = true;
        }
    }

    if (isAppmsgAd) {
        for (const key of APPMSGAD_DELETE_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(obj, key)) {
                delete obj[key];
                changed = true;
            }
        }
    }

    return changed;
}

const body = typeof $response !== "undefined" ? $response.body : "";
const url = typeof $request !== "undefined" ? ($request.url || "") : "";

if (!body) {
    $done({});
} else {
    let parsed;
    try {
        parsed = JSON.parse(body);
    } catch (_) {
        parsed = null;
    }

    if (!parsed || typeof parsed !== "object") {
        $done({});
    } else {
        const isAppmsgAd = /\/mp\/getappmsgad(?:\?|$)/i.test(url);
        const modified = cleanAdFields(parsed, isAppmsgAd);
        if (!modified) {
            $done({});
        } else {
            $done({ body: JSON.stringify(parsed) });
        }
    }
}
