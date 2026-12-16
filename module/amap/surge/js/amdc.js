/**
 * Short-circuit Alibaba AMDC HTTPDNS for AMap so Surge MitM intercepts *.amap.com.
 * @author ddgksf2013 (Upstream) / Orion
 */
const ua = $request.headers["User-Agent"] || $request.headers["user-agent"] || "";
if (/AMap/i.test(ua)) {
  $done({ response: { status: 200, headers: { "Content-Type": "text/plain" }, body: "" } });
} else {
  $done({});
}
