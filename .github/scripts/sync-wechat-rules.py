"""Sync clean WeChat domain and IP rulesets from upstream sources."""

import argparse
import datetime as dt
import http.client
import ipaddress
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.parse import quote, urljoin, urlsplit

UPSTREAM_V2FLY_TENCENT_URL = (
    "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/tencent"
)
UPSTREAM_LOYALSOLDIER_DIRECT_URL = (
    "https://raw.githubusercontent.com/Loyalsoldier/surge-rules/release/direct.txt"
)
UPSTREAM_BLACKMATRIX7_WECHAT_URL = (
    "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/WeChat/WeChat.list"
)

DEFAULT_OUTPUT = Path("rule/wechat/WeChat.list")
DEFAULT_IP_OUTPUT = Path("rule/wechat/WeChat-IP.list")

REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
MAX_BYTES = 8 * 1024 * 1024
USER_AGENT = "Mozilla/5.0 (compatible; Orion-Script-Lib-WeChat-Rules-Sync/1.0)"
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})

V2FLY_WECHAT_KEYWORDS = (
    "wechat",
    "weixin",
    "tenpay",
    "servicewechat",
    "qpic",
    "qlogo",
    "gtimg",
    "wxapp",
)

OFFICIAL_LOYALSOLDIER_RE = re.compile(
    r"^(?:"
    r"wechat(?:app|authdemo|develop|ify|legal|messenger|os|pay)?(?:-global)?\.(?:com(?:\.(?:hk|my))?|net|org|design|us)"
    r"|iot-tencent\.com"
    r"|globaltenpay\.com"
    r")$"
)

IPV4_PREFIX_KEYWORD_RE = re.compile(r"^DOMAIN-KEYWORD,(\d{1,3}\.\d{1,3}\.\d{1,3})\.$")

CURATED_EXACT_DOMAINS = (
    "apd-pcdnwxstat.teg.tencent-cloud.net",
    "btrace.qq.com",
    "finder.video.qq.com",
    "findermp.video.qq.com",
    "wxsmsdy.video.qq.com",
)

CURATED_SUFFIX_DOMAINS = (
    "weixin.qq.com.cn",
)

CURATED_IPV4_CIDRS = (
    "140.207.56.0/24",
    "157.148.36.0/24",
    "157.148.62.0/24",
    "182.50.12.0/24",
)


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


def parse_v2fly_tencent(content: str) -> tuple[set[str], set[str]]:
    """Extract WeChat/Tenpay domains from v2fly domain-list-community."""
    exact: set[str] = set()
    suffix: set[str] = set()
    for raw_line in content.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        token = line.split()[0].lower()
        if token.startswith(("regexp:", "include:", "keyword:")):
            continue
        is_full = token.startswith("full:")
        dom = token.removeprefix("full:").removeprefix("domain:")
        if not any(kw in dom for kw in V2FLY_WECHAT_KEYWORDS):
            continue
        if is_full:
            exact.add(dom)
        else:
            suffix.add(dom)
    return exact, suffix


def parse_loyalsoldier_wechat(content: str) -> set[str]:
    """Extract official WeChat/Tenpay domain suffixes from Loyalsoldier surge-rules."""
    suffix: set[str] = set()
    for raw_line in content.splitlines():
        line = raw_line.strip().lower()
        if not line or line.startswith("#"):
            continue
        dom = line.lstrip(".")
        if OFFICIAL_LOYALSOLDIER_RE.fullmatch(dom):
            suffix.add(dom)
    return suffix


def parse_blackmatrix7_domains(content: str) -> tuple[set[str], set[str]]:
    """Extract DOMAIN and DOMAIN-SUFFIX entries from blackmatrix7 WeChat.list."""
    exact: set[str] = set()
    suffix: set[str] = set()
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip().lower() for p in line.split(",")]
        if len(parts) < 2:
            continue
        if parts[0] == "domain":
            exact.add(parts[1])
        elif parts[0] == "domain-suffix":
            suffix.add(parts[1])
    return exact, suffix


def covered_by_suffix(domain: str, suffix_set: set[str]) -> bool:
    parts = domain.split(".")
    for i in range(len(parts)):
        if ".".join(parts[i:]) in suffix_set:
            return True
    return False


def build_ruleset(
    v2fly_tencent: str,
    loyalsoldier_direct: str,
    blackmatrix7_wechat: str,
) -> str:
    """Build clean cross-client classical WeChat domain ruleset without IP keywords."""
    v2_exact, v2_suffix = parse_v2fly_tencent(v2fly_tencent)
    loyal_suffix = parse_loyalsoldier_wechat(loyalsoldier_direct)
    bm7_exact, bm7_suffix = parse_blackmatrix7_domains(blackmatrix7_wechat)

    all_suffix = v2_suffix | loyal_suffix | bm7_suffix | set(CURATED_SUFFIX_DOMAINS)
    # Drop redundant subdomain suffixes already covered by a parent suffix.
    minimal_suffix = sorted(
        d for d in all_suffix
        if not any(d != parent and d.endswith(f".{parent}") for parent in all_suffix)
    )
    minimal_suffix_set = set(minimal_suffix)

    minimal_exact = sorted(
        d for d in (v2_exact | bm7_exact | set(CURATED_EXACT_DOMAINS))
        if not covered_by_suffix(d, minimal_suffix_set)
    )

    if len(minimal_suffix) < 20:
        raise ValueError(f"Upstream parse sanity check failed: suffix count={len(minimal_suffix)}")

    lines = [
        "# NAME: WeChat",
        "# DESC: 微信与海外 WeChat 直连域名规则集（自动同步 v2fly、Loyalsoldier 与经典微信域名，纯域名不耦合去广告且无低效 IP 关键词）",
        "# REPO: https://github.com/OrionG-hub/Script-Lib",
        f"# DOMAIN: {len(minimal_exact)}",
        f"# DOMAIN-SUFFIX: {len(minimal_suffix)}",
        f"# TOTAL: {len(minimal_exact) + len(minimal_suffix)}",
        "",
        *[f"DOMAIN,{d}" for d in minimal_exact],
        *[f"DOMAIN-SUFFIX,{d}" for d in minimal_suffix],
        "",
    ]
    return "\n".join(lines)


def build_ip_ruleset(blackmatrix7_wechat: str) -> str:
    """Build standalone WeChat IP/ASN ruleset for configs without china_ip rules."""
    v4_nets: list[ipaddress.IPv4Network] = [
        ipaddress.IPv4Network(cidr, strict=False) for cidr in CURATED_IPV4_CIDRS
    ]
    v6_nets: list[ipaddress.IPv6Network] = []
    asns: list[str] = []

    for raw_line in blackmatrix7_wechat.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        kw_match = IPV4_PREFIX_KEYWORD_RE.fullmatch(line)
        if kw_match:
            v4_nets.append(ipaddress.IPv4Network(f"{kw_match.group(1)}.0/24", strict=False))
            continue
        parts = [p.strip() for p in line.split(",")]
        rule_type = parts[0].upper()
        if rule_type == "IP-CIDR" and len(parts) >= 2:
            v4_nets.append(ipaddress.IPv4Network(parts[1], strict=False))
        elif rule_type == "IP-CIDR6" and len(parts) >= 2:
            v6_nets.append(ipaddress.IPv6Network(parts[1], strict=False))
        elif rule_type == "IP-ASN" and len(parts) >= 2 and parts[1].isdigit():
            if parts[1] not in asns:
                asns.append(parts[1])

    collapsed_v4 = list(ipaddress.collapse_addresses(v4_nets))
    collapsed_v6 = list(ipaddress.collapse_addresses(v6_nets))

    if not collapsed_v4 or not collapsed_v6:
        raise ValueError(
            f"Upstream IP parse sanity check failed: v4={len(collapsed_v4)}, v6={len(collapsed_v6)}"
        )

    lines = [
        "# NAME: WeChat-IP",
        "# DESC: 微信直连 IP 与 ASN 规则集（将旧版 IP 关键词规范化为 /24 CIDR，供无 china_ip 规则的配置在 IP 段选用）",
        "# REPO: https://github.com/OrionG-hub/Script-Lib",
        f"# IP-CIDR: {len(collapsed_v4)}",
        f"# IP-CIDR6: {len(collapsed_v6)}",
        f"# IP-ASN: {len(asns)}",
        f"# TOTAL: {len(collapsed_v4) + len(collapsed_v6) + len(asns)}",
        "",
        *[f"IP-CIDR,{net},no-resolve" for net in collapsed_v4],
        *[f"IP-CIDR6,{net},no-resolve" for net in collapsed_v6],
        *[f"IP-ASN,{asn},no-resolve" for asn in asns],
        "",
    ]
    return "\n".join(lines)


def write_if_changed(path: Path, content: str) -> bool:
    """Write UTF-8 file only when content differs."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Sync clean WeChat domain and IP rulesets.")
    parser.add_argument("--v2fly-url", default=UPSTREAM_V2FLY_TENCENT_URL)
    parser.add_argument("--loyalsoldier-url", default=UPSTREAM_LOYALSOLDIER_DIRECT_URL)
    parser.add_argument("--blackmatrix7-url", default=UPSTREAM_BLACKMATRIX7_WECHAT_URL)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--ip-output", type=Path, default=DEFAULT_IP_OUTPUT)
    args = parser.parse_args(argv)

    v2fly_text = fetch_text(args.v2fly_url)
    loyalsoldier_text = fetch_text(args.loyalsoldier_url)
    bm7_text = fetch_text(args.blackmatrix7_url)

    rendered = build_ruleset(v2fly_text, loyalsoldier_text, bm7_text)
    rendered_ip = build_ip_ruleset(bm7_text)

    changed = write_if_changed(args.output, rendered)
    ip_changed = write_if_changed(args.ip_output, rendered_ip)
    print(
        f"Sync complete ({dt.date.today()}): "
        f"domain={'updated' if changed else 'unchanged'}, "
        f"ip={'updated' if ip_changed else 'unchanged'}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
