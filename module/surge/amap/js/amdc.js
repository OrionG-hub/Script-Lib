/**
 * Block Alibaba AMDC HTTPDNS for AMap only so Surge MitM intercepts *.amap.com instead of direct-IP/QUIC.
 * @author ddgksf2013 (Upstream) / Orion
 */
const ua = $request.headers["User-Agent"] || $request.headers["user-agent"] || "";
if (/AMap/i.test(ua)) {
  $done({ body: "ddgksf2013" });
} else {
  $done({});
}
