"""Sync and optimize WeChat ad-removal Surge module and JS from upstream."""

import argparse
import http.client
import json
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import quote, urljoin, urlsplit

UPSTREAM_MP_SGMODULE_URL = (
    "https://raw.githubusercontent.com/QingRex/LoonKissSurge/refs/heads/main/"
    "Surge/Beta/%E5%BE%AE%E4%BF%A1%E5%85%AC%E4%BC%97%E5%8F%B7%E5%8E%BB%E5%B9%BF%E5%91%8A.beta.sgmodule"
)
UPSTREAM_MINIPROGRAM_SGMODULE_URL = (
    "https://raw.githubusercontent.com/QingRex/LoonKissSurge/refs/heads/main/"
    "Surge/Beta/%E5%BE%AE%E4%BF%A1%E5%B0%8F%E7%A8%8B%E5%BA%8F%E5%8E%BB%E5%B9%BF%E5%91%8A.beta.sgmodule"
)
UPSTREAM_NOBYDA_JS_URL = (
    "https://raw.githubusercontent.com/NobyDa/Script/master/QuantumultX/File/Wechat.js"
)
SCRIPT_RAW_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/wechat/js/wechat-ad.js"
)

DEFAULT_OUTPUT = Path("module/surge/wechat/WeChat-Remove-Ads.sgmodule")
DEFAULT_JS_OUTPUT = Path("module/surge/wechat/js/wechat-ad.js")

REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
MAX_BYTES = 2 * 1024 * 1024
USER_AGENT = "Orion-Script-Lib-WeChat-Sync/1.0"
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})

HEADER_TEMPLATE = """#!name=微信去广告
#!desc=微信公众号、小程序去广告及遥测拦截。
#!author=Choler, NobyDa, RuCu6, 可莉🅥 (Upstream) / Orion
#!icon=https://raw.githubusercontent.com/luestr/IconResource/main/App_icon/120px/Weixin.png
#!category=去广告
#!openUrl=https://apps.apple.com/app/id414478124
"""

WECHAT_CORE_RULES = (
    "AND,((DOMAIN,mp.weixin.qq.com),(PROTOCOL,UDP),(DEST-PORT,443)),REJECT-NO-DROP",
    "DOMAIN-SUFFIX,wxs.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,wxsmsdy.video.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,wxsnsad.tc.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,ad.weixin.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,badjs.weixinbridge.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,apd-pcdnwxstat.teg.tencent-cloud.net,REJECT,extended-matching,pre-matching",
    "DOMAIN,wetelemetry.weixin.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,dns.weixin.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,dns.weixin.qq.com.cn,REJECT,extended-matching,pre-matching",
    "DOMAIN,udns.weixin.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN,aedns.weixin.qq.com,REJECT,extended-matching,pre-matching",
    "DOMAIN-KEYWORD,wxsnsdy,REJECT,extended-matching,pre-matching",
)

GETAPPMSGAD_MAP_LOCAL = (
    '^https?:\\/\\/mp\\.weixin\\.qq\\.com\\/mp\\/getappmsgad(?:\\?|$) '
    'data-type=text '
    'data="{\\"base_resp\\":{\\"ret\\":0,\\"errmsg\\":\\"ok\\"},\\"advertisement_num\\":0,\\"advertisement_info\\":[]}" '
    'status-code=200 header="Content-Type:application/json"'
)

ORION_EXTRA_MAP_LOCAL = (
    '^https?:\\/\\/mp\\.weixin\\.qq\\.com\\/mp\\/(?:cps_product_info|jsmonitor|masonryfeed|relatedarticle|ad_report|appmsg_ad|searchkeywordreport|relatedsearchword)(?:\\?|$) '
    'data-type=text data="{}" status-code=200 header="Content-Type:application/json"',
)

BASE_AD_ASSIGNMENTS: dict[str, object] = {
    "advertisement_num": 0,
    "advertisement_info": [],
    "ad_info": [],
    "insert_ad_info": [],
    "mid_ad_info": [],
    "video_ad_info": [],
}

BASE_AD_DELETES: tuple[str, ...] = (
    "cps_product_info",
    "cps_info",
    "reward_ad_info",
    "ad_pos",
)

APPMSGAD_ONLY_DELETES: tuple[str, ...] = ("appid",)


def fetch_text(url: str) -> str:
    """Fetch UTF-8 text over HTTPS with retry and redirect support."""
    last_err: Exception | None = None
    ssl_ctx = ssl.create_default_context()

    for attempt in range(MAX_RETRIES + 1):
        try:
            current = url
            for _ in range(MAX_REDIRECTS + 1):
                parsed = urlsplit(current)
                if parsed.scheme != "https" or not parsed.hostname:
                    raise ValueError(f"Only HTTPS URLs are supported: {current}")
                target = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
                if parsed.query:
                    target = f"{target}?{parsed.query}"

                conn = http.client.HTTPSConnection(
                    parsed.hostname,
                    parsed.port or 443,
                    timeout=REQUEST_TIMEOUT,
                    context=ssl_ctx,
                )
                try:
                    conn.request("GET", target, headers={"User-Agent": USER_AGENT})
                    resp = conn.getresponse()
                    if resp.status in REDIRECT_STATUSES:
                        location = resp.getheader("Location")
                        resp.read()
                        if not location:
                            raise RuntimeError(f"HTTP {resp.status} redirect missing Location: {current}")
                        current = urljoin(current, location)
                        continue
                    if resp.status != 200:
                        resp.read()
                        raise RuntimeError(f"HTTP {resp.status} fetching {current}")
                    data = resp.read(MAX_BYTES + 1)
                    if len(data) > MAX_BYTES:
                        raise RuntimeError(f"Response exceeds {MAX_BYTES} bytes: {current}")
                    return data.decode("utf-8")
                finally:
                    conn.close()
            raise RuntimeError(f"Too many redirects for {url}")
        except (http.client.HTTPException, OSError, TimeoutError, RuntimeError) as exc:
            last_err = exc
            if attempt < MAX_RETRIES:
                time.sleep(0.5 * (2 ** attempt))

    raise RuntimeError(f"Failed to fetch {url}: {last_err}") from last_err


def parse_sgmodule_sections(content: str) -> tuple[str | None, dict[str, list[str]]]:
    """Parse #!date and [Section] lines from an upstream Surge module."""
    date_value: str | None = None
    sections: dict[str, list[str]] = {}
    current_section: str | None = None

    for raw_line in content.lstrip("\ufeff").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        date_match = re.match(r"^#!date\s*=\s*(.+)$", line)
        if date_match:
            date_value = date_match.group(1).strip()
            continue
        if line.startswith("#"):
            continue
        section_match = re.fullmatch(r"\[([^\]]+)\]", line)
        if section_match:
            current_section = section_match.group(1).strip()
            sections.setdefault(current_section, [])
            continue
        if current_section is not None:
            sections[current_section].append(line)

    return date_value, sections


def dedupe_keep_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            result.append(item)
    return result


def parse_upstream_wechat_js(content: str) -> tuple[dict[str, object], list[str]]:
    """Extract top-level obj field overrides and deletes from upstream Wechat.js."""
    if "$done" not in content or "$response" not in content:
        raise ValueError("Upstream Wechat.js sanity check failed: missing $done/$response")

    assignments: dict[str, object] = {}
    deletes: list[str] = []

    for match in re.finditer(r"\bobj\.([A-Za-z0-9_]+)\s*=\s*(0|\[\]|\{\}|null|false)\s*;", content):
        key, raw_val = match.group(1), match.group(2)
        assignments[key] = json.loads(raw_val)

    for match in re.finditer(r"\bdelete\s+obj\.([A-Za-z0-9_]+)\s*;", content):
        deletes.append(match.group(1))

    return assignments, deletes


def is_wechat_core_rule(rule: str) -> bool:
    lowered = rule.lower()
    if lowered.startswith("domain,") and ".wxs.qq.com," in lowered:
        return False
    return any(token in lowered for token in ("wxs.qq.com", "wxsnsdy", "wxsmsdy", "weixin.qq.com", "weixinbridge.com"))


def normalize_map_local(line: str) -> str | None:
    """Skip upstream rules superseded by Orion's enhanced Map Local rules."""
    lowered = line.lower()
    if any(
        ep in lowered
        for ep in (
            "getappmsgad",
            "cps_product_info",
            "jsmonitor",
            "masonryfeed",
            "relatedarticle",
            "relatedsearchword",
        )
    ):
        return None
    return line


def extract_mitm_hosts(mitm_lines: list[str]) -> list[str]:
    hosts: list[str] = ["mp.weixin.qq.com"]
    for line in mitm_lines:
        match = re.match(r"^hostname\s*=\s*(?:%APPEND%\s*)?(.+)$", line, re.IGNORECASE)
        if not match:
            continue
        for host in match.group(1).split(","):
            cleaned = host.strip()
            if cleaned and cleaned not in hosts:
                hosts.append(cleaned)
    return hosts


def build_js(upstream_assignments: dict[str, object], upstream_deletes: list[str]) -> str:
    """Build hosted Surge response script combining upstream fields and Orion optimizations."""
    merged_assignments = {**BASE_AD_ASSIGNMENTS, **upstream_assignments}
    merged_deletes = dedupe_keep_order([
        *BASE_AD_DELETES,
        *[k for k in upstream_deletes if k not in APPMSGAD_ONLY_DELETES],
    ])
    appmsgad_deletes = dedupe_keep_order([
        *APPMSGAD_ONLY_DELETES,
        *[k for k in upstream_deletes if k in APPMSGAD_ONLY_DELETES],
    ])

    assignments_json = json.dumps(merged_assignments, ensure_ascii=False, indent=4)
    deletes_json = json.dumps(merged_deletes, ensure_ascii=False)
    appmsgad_deletes_json = json.dumps(appmsgad_deletes, ensure_ascii=False)

    return f"""/**
 * wechat-ad.js: 微信公众号文章响应体去广告净化脚本
 * @author NobyDa (Upstream) / Orion
 */

const AD_FIELD_DEFAULTS = {assignments_json};

const AD_DELETE_FIELDS = {deletes_json};
const APPMSGAD_DELETE_FIELDS = {appmsgad_deletes_json};

function cleanAdFields(obj, isAppmsgAd) {{
    if (!obj || typeof obj !== "object") return false;
    let changed = false;

    for (const [key, fallback] of Object.entries(AD_FIELD_DEFAULTS)) {{
        const hasKey = Object.prototype.hasOwnProperty.call(obj, key);
        if (!hasKey && !isAppmsgAd) continue;

        const cur = obj[key];
        if (Array.isArray(fallback)) {{
            if (!Array.isArray(cur) || cur.length !== 0) {{
                obj[key] = [];
                changed = true;
            }}
        }} else if (fallback && typeof fallback === "object") {{
            if (!cur || typeof cur !== "object" || Array.isArray(cur) || Object.keys(cur).length !== 0) {{
                obj[key] = {{}};
                changed = true;
            }}
        }} else if (cur !== fallback) {{
            obj[key] = fallback;
            changed = true;
        }}
    }}

    for (const key of AD_DELETE_FIELDS) {{
        if (Object.prototype.hasOwnProperty.call(obj, key)) {{
            delete obj[key];
            changed = true;
        }}
    }}

    if (isAppmsgAd) {{
        for (const key of APPMSGAD_DELETE_FIELDS) {{
            if (Object.prototype.hasOwnProperty.call(obj, key)) {{
                delete obj[key];
                changed = true;
            }}
        }}
    }}

    return changed;
}}

const reqUrl = typeof $request !== "undefined" ? ($request.url || "") : "";
const isAppmsgAd = /\\/mp\\/getappmsgad(?:\\?|$)/i.test(reqUrl);

if (typeof $response === "undefined" && isAppmsgAd) {{
    $done({{
        response: {{
            status: 200,
            headers: {{ "Content-Type": "application/json" }},
            body: '{{"base_resp":{{"ret":0,"errmsg":"ok"}},"advertisement_num":0,"advertisement_info":[]}}'
        }}
    }});
}} else {{
    const body = typeof $response !== "undefined" ? $response.body : "";
    if (!body) {{
        $done({{}});
    }} else {{
        try {{
            const parsed = JSON.parse(body);
            $done(cleanAdFields(parsed, isAppmsgAd) ? {{ body: JSON.stringify(parsed) }} : {{}});
        }} catch (_) {{
            $done({{}});
        }}
    }}
}}
"""


def build_module(mp_sgmodule: str, miniprogram_sgmodule: str, script_url: str) -> str:
    """Build merged WeChat Surge .sgmodule from upstream sources and Orion enhancements."""
    mp_date, mp_sections = parse_sgmodule_sections(mp_sgmodule)
    _, mini_sections = parse_sgmodule_sections(miniprogram_sgmodule)

    upstream_rules = [
        line
        for line in [*mp_sections.get("Rule", []), *mini_sections.get("Rule", [])]
        if is_wechat_core_rule(line)
    ]
    rules = dedupe_keep_order([*WECHAT_CORE_RULES, *upstream_rules])

    upstream_map_local = [
        normalized
        for line in mp_sections.get("Map Local", [])
        if (normalized := normalize_map_local(line)) is not None
    ]
    map_local = dedupe_keep_order([
        GETAPPMSGAD_MAP_LOCAL,
        *ORION_EXTRA_MAP_LOCAL,
        *upstream_map_local,
    ])

    url_rewrites = dedupe_keep_order(mp_sections.get("URL Rewrite", []))
    body_rewrites = dedupe_keep_order(mp_sections.get("Body Rewrite", []))

    scripts = dedupe_keep_order([
        f"微信公众号扩展去广告 = type=http-response, pattern=^https?:\\/\\/mp\\.weixin\\.qq\\.com\\/mp\\/getappmsgext(?:\\?|$), script-path={script_url}, requires-body=true, timeout=5",
        *mp_sections.get("Script", []),
    ])

    mitm_hosts = extract_mitm_hosts(mp_sections.get("MITM", []))

    if not rules or not map_local:
        raise ValueError(
            f"Upstream parse sanity check failed: rules={len(rules)}, map_local={len(map_local)}"
        )

    lines = [HEADER_TEMPLATE.rstrip()]
    if mp_date:
        lines.append(f"#!date={mp_date}")

    section_blocks = [
        ("Rule", rules),
        ("URL Rewrite", url_rewrites),
        ("Body Rewrite", body_rewrites),
        ("Map Local", map_local),
        ("Script", scripts),
        ("MITM", [f"hostname = %APPEND% {', '.join(mitm_hosts)}"]),
    ]
    for title, items in section_blocks:
        if items:
            lines.extend(["", f"[{title}]", *items])
    lines.append("")
    return "\n".join(lines)


def write_if_changed(path: Path, content: str) -> bool:
    """Write UTF-8 file only when content differs."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Sync WeChat ad-removal Surge module from upstream.")
    parser.add_argument("--upstream-mp", default=UPSTREAM_MP_SGMODULE_URL, help="Upstream WeChat MP sgmodule URL.")
    parser.add_argument("--upstream-mini", default=UPSTREAM_MINIPROGRAM_SGMODULE_URL, help="Upstream MiniProgram sgmodule URL.")
    parser.add_argument("--upstream-js", default=UPSTREAM_NOBYDA_JS_URL, help="Upstream NobyDa Wechat.js URL.")
    parser.add_argument("--script-url", default=SCRIPT_RAW_URL, help="Hosted JS URL written into .sgmodule.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Destination .sgmodule path.")
    parser.add_argument("--js-output", type=Path, default=DEFAULT_JS_OUTPUT, help="Destination .js path.")
    args = parser.parse_args(argv)

    mp_content = fetch_text(args.upstream_mp)
    mini_content = fetch_text(args.upstream_mini)
    js_content = fetch_text(args.upstream_js)

    upstream_assignments, upstream_deletes = parse_upstream_wechat_js(js_content)
    rendered_module = build_module(mp_content, mini_content, args.script_url)
    rendered_js = build_js(upstream_assignments, upstream_deletes)

    mod_changed = write_if_changed(args.output, rendered_module)
    js_changed = write_if_changed(args.js_output, rendered_js)

    from render_client_modules import sync_derived_from_sgmodule

    derived = sync_derived_from_sgmodule(args.output)
    derived_msg = "".join(
        f", {k}={'updated' if v else 'unchanged'}" for k, v in derived.items()
    )
    print(
        f"Sync complete: module={'updated' if mod_changed else 'unchanged'}, "
        f"script={'updated' if js_changed else 'unchanged'}{derived_msg}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
