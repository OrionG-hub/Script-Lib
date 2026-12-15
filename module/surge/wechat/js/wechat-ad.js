/**
 * wechat-ad.js: 微信公众号文章响应体去广告净化脚本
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
        const hasKey = Object.prototype.hasOwnProperty.call(obj, key);
        if (!hasKey && !isAppmsgAd) continue;

        const cur = obj[key];
        if (Array.isArray(fallback)) {
            if (!Array.isArray(cur) || cur.length !== 0) {
                obj[key] = [];
                changed = true;
            }
        } else if (fallback && typeof fallback === "object") {
            if (!cur || typeof cur !== "object" || Array.isArray(cur) || Object.keys(cur).length !== 0) {
                obj[key] = {};
                changed = true;
            }
        } else if (cur !== fallback) {
            obj[key] = fallback;
            changed = true;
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

const reqUrl = typeof $request !== "undefined" ? ($request.url || "") : "";
const isAppmsgAd = /\/mp\/getappmsgad(?:\?|$)/i.test(reqUrl);

if (typeof $response === "undefined" && isAppmsgAd) {
    $done({
        response: {
            status: 200,
            headers: { "Content-Type": "application/json" },
            body: '{"base_resp":{"ret":0,"errmsg":"ok"},"advertisement_num":0,"advertisement_info":[]}'
        }
    });
} else {
    const body = typeof $response !== "undefined" ? $response.body : "";
    if (!body) {
        $done({});
    } else {
        try {
            const parsed = JSON.parse(body);
            $done(cleanAdFields(parsed, isAppmsgAd) ? { body: JSON.stringify(parsed) } : {});
        } catch (_) {
            $done({});
        }
    }
}
