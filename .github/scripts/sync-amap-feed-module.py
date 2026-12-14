"""Sync a focused Amap feed/moments-blocking Surge module from upstream."""

import argparse
import http.client
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import quote, urljoin, urlsplit

UPSTREAM_URL = (
    "https://raw.githubusercontent.com/QingRex/LoonKissSurge/refs/heads/main/"
    "Surge/Beta/%E9%AB%98%E5%BE%B7%E5%9C%B0%E5%9B%BE%E5%8E%BB%E5%B9%BF%E5%91%8A.beta.sgmodule"
)
DEFAULT_OUTPUT = Path("module/surge/amap/Amap-Feed-Block.sgmodule")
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

SCRIPT_NAME_KEYWORDS = (
    "附近",
    "动态",
    "信息流",
    "朋友圈",
    "扫街",
    "社交",
    "首页",
)

EXCLUDE_KEYWORDS = (
    "usr-profile-fc",
    "ridewalk-end",
    "m5-zb.amap.com",
    "boss/",
    "promotion-web",
)

HEADER_TEMPLATE = """#!name=高德仅屏蔽动态与信息流
#!desc=仅屏蔽高德地图首页底部信息流、附近动态、发现推荐及社交消息推送（每日自动同步上游规则）
#!author=RuCu6, kelv1n1n, 可莉🅥 (Upstream) / Orion (Subset)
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


def parse_sgmodule(content: str) -> tuple[dict[str, str], dict[str, list[str]]]:
    """Parse Surge module metadata headers and [Section] line lists."""
    meta: dict[str, str] = {}
    sections: dict[str, list[str]] = {}
    current_section: str | None = None

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#!"):
            if "=" in line:
                key, value = line[2:].split("=", 1)
                meta[key.strip()] = value.strip()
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

    return meta, sections


def is_feed_line(line: str, *, check_script_name: bool = False) -> bool:
    """Return True if a rule/script line targets Amap social feed, nearby, or home cards."""
    normalized = line.lower().replace("\\/", "/").replace("\\.", ".")
    if any(kw in normalized for kw in EXCLUDE_KEYWORDS):
        return False
    if any(kw in normalized for kw in FEED_URL_KEYWORDS):
        return True
    if check_script_name and "=" in line:
        name = line.split("=", 1)[0].strip()
        return any(kw in name for kw in SCRIPT_NAME_KEYWORDS)
    return False


def build_module(upstream_content: str) -> str:
    """Build the focused Amap feed-blocking .sgmodule from upstream content."""
    meta, sections = parse_sgmodule(upstream_content)

    map_local = [line for line in sections.get("Map Local", []) if is_feed_line(line)]
    scripts = [line for line in sections.get("Script", []) if is_feed_line(line, check_script_name=True)]
    mitm = [line for line in sections.get("MITM", []) if line.lower().startswith("hostname")]

    if not map_local or not scripts or not mitm:
        raise ValueError(
            "Upstream parse sanity check failed: "
            f"map_local={len(map_local)}, scripts={len(scripts)}, mitm={len(mitm)}"
        )

    lines = [HEADER_TEMPLATE.rstrip()]
    if "date" in meta:
        lines.append(f"#!date={meta['date']}")
    lines.extend([
        "",
        "[Map Local]",
        *map_local,
        "",
        "[Script]",
        *scripts,
        "",
        "[MITM]",
        *mitm,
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
    parser.add_argument("--upstream", default=UPSTREAM_URL, help="Upstream Surge module URL.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Destination .sgmodule path.")
    args = parser.parse_args(argv)

    upstream_content = fetch_text(args.upstream)
    rendered = build_module(upstream_content)
    changed = write_if_changed(args.output, rendered)
    status = "updated" if changed else "unchanged"
    print(f"Amap feed-block module {status}: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
