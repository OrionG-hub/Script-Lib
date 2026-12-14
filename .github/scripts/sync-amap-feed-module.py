"""Sync a focused Amap feed/moments-blocking Surge module and JS from upstream."""

import argparse
import http.client
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import quote, urljoin, urlsplit

UPSTREAM_REWRITE_URL = (
    "https://raw.githubusercontent.com/ddgksf2013/Rewrite/refs/heads/master/AdBlock/AmapAds.conf"
)
UPSTREAM_SCRIPT_URL = (
    "https://raw.githubusercontent.com/ddgksf2013/Scripts/refs/heads/master/amap.js"
)
SCRIPT_RAW_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/js/amap.js"
)
DEFAULT_OUTPUT = Path("module/surge/amap/Amap-Remove-Ads.sgmodule")
DEFAULT_JS_OUTPUT = Path("module/surge/amap/js/amap.js")

REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
MAX_BYTES = 2 * 1024 * 1024
USER_AGENT = "Orion-Script-Lib-Amap-Sync/1.0"
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})

FEED_URL_KEYWORDS = (
    "ai_rec",
    "sns.amap.com",
    "msgbox",
    "notice/list",
    "scene/recommend",
    "af-nearby",
    "nearbyrec_smart",
    "main-page",
    "aocs/updatable",
    "feed_list",
    "feeds",
    "moment",
    "social",
    "dynamic",
    "square",
    "timeline",
    "circle",
)

EXCLUDE_KEYWORDS = (
    "usr-profile-fc",
    "nodefaas",
    "splash_screen",
    "ridewalk-end",
    "m5-zb.amap.com",
    "boss/",
    "promotion-web",
    "route-plan",
    "new_hotword",
    "weather",
    "ads_attribution",
)

HEADER_TEMPLATE = """#!name=高德去广告
#!desc=仅屏蔽高德地图首页底部信息流、附近动态、发现推荐及社交消息推送（每日自动同步上游规则与脚本）
#!author=ddgksf2013 (Upstream) / Orion (Subset)
#!icon=https://raw.githubusercontent.com/luestr/IconResource/main/App_icon/120px/Amap.png
#!category=去广告
#!openUrl=https://apps.apple.com/app/id461703208
"""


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


def is_feed_pattern(pattern: str) -> bool:
    """Return True if a URL regex targets Amap social feed, nearby, or home cards."""
    normalized = pattern.lower().replace("\\/", "/").replace("\\.", ".")
    if any(kw in normalized for kw in EXCLUDE_KEYWORDS):
        return False
    return any(kw in normalized for kw in FEED_URL_KEYWORDS)


def clean_rule_name(comment: str, fallback: str) -> str:
    """Extract a clean Surge script name from an upstream QX comment line."""
    name = re.sub(r"^#\s*>\s*", "", comment).strip()
    name = re.sub(r"@\S+$", "", name).strip()
    name = re.sub(r"^高德地图[_-]?", "", name).strip()
    return name or fallback


def parse_qx_rewrite(content: str, script_url: str) -> tuple[str | None, list[str], list[str]]:
    """Parse QX rewrite rules into Surge [Map Local] and [Script] lines."""
    update_time: str | None = None
    map_local: list[str] = []
    scripts: list[str] = []
    pending_comment = ""
    seen_names: set[str] = set()

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        time_match = re.match(r"^//\s*@UpdateTime\s+(.+)$", line)
        if time_match:
            update_time = time_match.group(1).strip()
            continue
        if line.startswith("//"):
            continue
        if line.startswith("# >"):
            pending_comment = line
            continue
        if line.startswith("#"):
            continue

        parts = line.split()
        if len(parts) < 3 or parts[1] != "url":
            pending_comment = ""
            continue

        pattern, action = parts[0], parts[2]
        if not is_feed_pattern(pattern):
            pending_comment = ""
            continue

        if action in {"reject-dict", "reject-200"}:
            map_local.append(
                f'{pattern} data-type=text data="{{}}" status-code=200 header="Content-Type:application/json"'
            )
        elif action == "script-response-body":
            base_name = clean_rule_name(pending_comment, f"高德动态净化_{len(scripts) + 1}")
            name = base_name
            suffix = 2
            while name in seen_names:
                name = f"{base_name}_{suffix}"
                suffix += 1
            seen_names.add(name)
            scripts.append(
                f"{name} = type=http-response, pattern={pattern}, "
                f"script-path={script_url}, requires-body=true"
            )
        pending_comment = ""

    return update_time, map_local, scripts


def build_module(upstream_rewrite: str, script_url: str) -> str:
    """Build the focused Amap Surge .sgmodule from upstream QX rewrite content."""
    update_time, map_local, scripts = parse_qx_rewrite(upstream_rewrite, script_url)
    if not map_local or not scripts:
        raise ValueError(
            f"Upstream parse sanity check failed: map_local={len(map_local)}, scripts={len(scripts)}"
        )

    lines = [HEADER_TEMPLATE.rstrip()]
    if update_time:
        lines.append(f"#!date={update_time}")
    lines.extend([
        "",
        "[Map Local]",
        *map_local,
        "",
        "[Script]",
        *scripts,
        "",
        "[MITM]",
        "hostname = %APPEND% *.amap.com",
        "",
    ])
    return "\n".join(lines)


def write_if_changed(path: Path, content: str) -> bool:
    """Write UTF-8 file only when content differs."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Sync Amap feed-blocking Surge module from upstream.")
    parser.add_argument("--upstream-rewrite", default=UPSTREAM_REWRITE_URL, help="Upstream QX rewrite URL.")
    parser.add_argument("--upstream-script", default=UPSTREAM_SCRIPT_URL, help="Upstream JS script URL.")
    parser.add_argument("--script-url", default=SCRIPT_RAW_URL, help="Hosted JS URL written into .sgmodule.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Destination .sgmodule path.")
    parser.add_argument("--js-output", type=Path, default=DEFAULT_JS_OUTPUT, help="Destination .js path.")
    args = parser.parse_args(argv)

    rewrite_content = fetch_text(args.upstream_rewrite)
    script_content = fetch_text(args.upstream_script)
    if "$done" not in script_content or "$response" not in script_content:
        raise ValueError("Upstream JS sanity check failed: unexpected script content")

    rendered = build_module(rewrite_content, args.script_url)
    mod_changed = write_if_changed(args.output, rendered)
    js_changed = write_if_changed(args.js_output, script_content)
    print(
        f"Sync complete: module={'updated' if mod_changed else 'unchanged'}, "
        f"script={'updated' if js_changed else 'unchanged'}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
