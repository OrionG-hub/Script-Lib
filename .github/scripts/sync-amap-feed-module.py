"""Sync Amap ad-removal Surge module and JS from ddgksf2013 and LoonKissSurge."""

import argparse
import http.client
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import quote, urljoin, urlsplit

UPSTREAM_QX_URL = (
    "https://raw.githubusercontent.com/ddgksf2013/Rewrite/refs/heads/master/AdBlock/AmapAds.conf"
)
UPSTREAM_SCRIPT_URL = (
    "https://raw.githubusercontent.com/ddgksf2013/Scripts/refs/heads/master/amap.js"
)
UPSTREAM_KELEE_SURGE_URL = (
    "https://raw.githubusercontent.com/QingRex/LoonKissSurge/refs/heads/main/"
    "Surge/Beta/%E9%AB%98%E5%BE%B7%E5%9C%B0%E5%9B%BE%E5%8E%BB%E5%B9%BF%E5%91%8A.beta.sgmodule"
)
SCRIPT_RAW_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/js/amap.js"
)
AMDC_SCRIPT_RAW_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/js/amdc.js"
)
PROFILE_SCRIPT_RAW_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/module/surge/amap/js/amap-profile-clean.js"
)
QUIC_BLOCK_RULE = "AND,((DOMAIN-SUFFIX,amap.com),(PROTOCOL,UDP),(DEST-PORT,443)),REJECT-NO-DROP"
ORION_EXTRA_MAP_LOCAL = (
    '^https?:\\/\\/.*\\.amap\\.com\\/ws\\/info_bff\\/contentFeed data-type=text data="{}" status-code=200 header="Content-Type:application/json"',
    '^https?:\\/\\/.*\\.amap\\.com\\/ws\\/faas\\/amap-navigation\\/task-platform\\/ data-type=text data="{\\"code\\":1,\\"message\\":\\"Successful.\\",\\"result\\":true,\\"data\\":{}}" status-code=200 header="Content-Type:application/json"',
)
DEFAULT_OUTPUT = Path("module/surge/amap/Amap-Remove-Ads.sgmodule")
DEFAULT_JS_OUTPUT = Path("module/surge/amap/js/amap.js")

REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
MAX_BYTES = 2 * 1024 * 1024
USER_AGENT = "Orion-Script-Lib-Amap-Sync/1.0"
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})

EXCLUDED_PATTERNS = (
    "amdc.m.taobao.com",
    "valueadded/weather",
)

KELEE_MAP_LOCAL_SKIP = (
    "ai_rec",
    "scene/recommend",
    "new_hotword",
    "notice/list",
    "valueadded/weather",
)

HEADER_TEMPLATE = """#!name=高德去广告
#!desc=高德地图去广告，清理开屏、首页、附近、打车及「我的」页面推广。
#!author=ddgksf2013, RuCu6, kelv1n1n, 可莉🅥 (Upstream) / Orion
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


def normalize_pattern(pattern: str) -> str:
    return pattern.lower().replace("\\/", "/").replace("\\.", ".")


def is_excluded(pattern: str) -> bool:
    normalized = normalize_pattern(pattern)
    return any(kw in normalized for kw in EXCLUDED_PATTERNS)


def clean_rule_name(comment: str, fallback: str) -> str:
    """Extract a clean Surge script name from an upstream QX comment line."""
    name = re.sub(r"^#\s*>\s*", "", comment).strip()
    name = re.sub(r"@\S+$", "", name).strip()
    name = re.sub(r"^高德地图[_-]?", "", name).strip()
    return name or fallback


def parse_qx_rewrite(content: str, script_url: str) -> tuple[str | None, list[str], list[str], list[str]]:
    """Parse QX rewrite rules into Surge [URL Rewrite], [Map Local], and [Script] lines."""
    update_time: str | None = None
    url_rewrites: list[str] = []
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
        if is_excluded(pattern):
            pending_comment = ""
            continue

        if action == "reject":
            url_rewrites.append(f"{pattern} - reject")
        elif action == "reject-img":
            url_rewrites.append(f"{pattern} - reject-tinygif")
        elif action in {"reject-dict", "reject-200"}:
            map_local.append(
                f'{pattern} data-type=text data="{{}}" status-code=200 header="Content-Type:application/json"'
            )
        elif action == "script-response-body":
            base_name = clean_rule_name(pending_comment, f"高德净化_{len(scripts) + 1}")
            name = base_name
            suffix = 2
            while name in seen_names:
                name = f"{base_name}_{suffix}"
                suffix += 1
            seen_names.add(name)
            target_script = (
                PROFILE_SCRIPT_RAW_URL
                if "profile/index/node" in normalize_pattern(pattern)
                else script_url
            )
            scripts.append(
                f"{name} = type=http-response, pattern={pattern}, "
                f"script-path={target_script}, requires-body=true"
            )
        pending_comment = ""

    return update_time, url_rewrites, map_local, scripts


def parse_sgmodule_sections(content: str) -> dict[str, list[str]]:
    """Parse [Section] lines from an upstream Surge module."""
    sections: dict[str, list[str]] = {}
    current_section: str | None = None

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        section_match = re.fullmatch(r"\[([^\]]+)\]", line)
        if section_match:
            current_section = section_match.group(1).strip()
            sections.setdefault(current_section, [])
            continue
        if current_section is not None:
            sections[current_section].append(line)

    return sections


def dedupe_keep_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            result.append(item)
    return result


def merge_body_rewrites(lines: list[str]) -> list[str]:
    """Merge http-response-jq delpaths rules sharing the same URL pattern."""
    delpaths_re = re.compile(
        r"^(http-response-jq\s+\S+)\s+'delpaths\(\[(.+)\]\)'$"
    )
    grouped_paths: dict[str, list[str]] = {}
    order: list[tuple[str, str]] = []

    for line in lines:
        match = delpaths_re.match(line)
        if not match:
            order.append(("raw", line))
            continue
        prefix, paths_expr = match.group(1), match.group(2).strip()
        if prefix not in grouped_paths:
            grouped_paths[prefix] = []
            order.append(("jq", prefix))
        grouped_paths[prefix].append(paths_expr)

    merged: list[str] = []
    for kind, val in order:
        if kind == "raw":
            merged.append(val)
        else:
            joined = ",".join(grouped_paths[val])
            merged.append(f"{val} 'delpaths([{joined}])'")
    return merged


def build_module(qx_rewrite: str, kelee_surge: str, script_url: str) -> str:
    """Build merged Amap Surge .sgmodule without external kelee.one JS dependencies."""
    update_time, url_rewrites, qx_map_local, scripts = parse_qx_rewrite(qx_rewrite, script_url)
    kelee_sections = parse_sgmodule_sections(kelee_surge)

    rules = dedupe_keep_order([
        QUIC_BLOCK_RULE,
        *[
            line
            for line in kelee_sections.get("Rule", [])
            if "amap.com" in line.lower()
        ],
    ])
    body_rewrites = merge_body_rewrites(kelee_sections.get("Body Rewrite", []))
    extra_map_local = [
        line
        for line in kelee_sections.get("Map Local", [])
        if not any(kw in normalize_pattern(line) for kw in KELEE_MAP_LOCAL_SKIP)
    ]

    map_local = dedupe_keep_order([*qx_map_local, *extra_map_local, *ORION_EXTRA_MAP_LOCAL])
    all_scripts = [
        f"amdc处理 = type=http-request, pattern=^https?:\\/\\/amdc\\.m\\.taobao\\.com, script-path={AMDC_SCRIPT_RAW_URL}, timeout=5",
        *scripts,
    ]
    if not map_local or not scripts:
        raise ValueError(
            f"Upstream parse sanity check failed: map_local={len(map_local)}, scripts={len(scripts)}"
        )

    lines = [HEADER_TEMPLATE.rstrip()]
    if update_time:
        lines.append(f"#!date={update_time}")

    section_blocks = [
        ("Rule", rules),
        ("URL Rewrite", url_rewrites),
        ("Body Rewrite", body_rewrites),
        ("Map Local", map_local),
        ("Script", all_scripts),
        ("MITM", ["hostname = %APPEND% *.amap.com, amdc.m.taobao.com"]),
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
    parser = argparse.ArgumentParser(description="Sync Amap ad-removal Surge module from upstream.")
    parser.add_argument("--upstream-qx", default=UPSTREAM_QX_URL, help="Upstream QX rewrite URL.")
    parser.add_argument("--upstream-kelee", default=UPSTREAM_KELEE_SURGE_URL, help="Upstream Surge module URL.")
    parser.add_argument("--upstream-script", default=UPSTREAM_SCRIPT_URL, help="Upstream JS script URL.")
    parser.add_argument("--script-url", default=SCRIPT_RAW_URL, help="Hosted JS URL written into .sgmodule.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Destination .sgmodule path.")
    parser.add_argument("--js-output", type=Path, default=DEFAULT_JS_OUTPUT, help="Destination .js path.")
    args = parser.parse_args(argv)

    qx_content = fetch_text(args.upstream_qx)
    kelee_content = fetch_text(args.upstream_kelee)
    script_content = fetch_text(args.upstream_script)
    if "$done" not in script_content or "$response" not in script_content:
        raise ValueError("Upstream JS sanity check failed: unexpected script content")

    rendered = build_module(qx_content, kelee_content, args.script_url)
    mod_changed = write_if_changed(args.output, rendered)
    js_changed = write_if_changed(args.js_output, script_content)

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
