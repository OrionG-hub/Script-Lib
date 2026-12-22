"""Sync clean cross-client AI domain and IP rulesets from maintained upstreams."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import ipaddress
import json
from pathlib import Path
import re
import sys

from http_utils import fetch_many_text, fetch_text

DEFAULT_OUTPUT_DIR = Path("rule/ai")

REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
MAX_BYTES = 8 * 1024 * 1024
USER_AGENT = "Mozilla/5.0 (compatible; Orion-Script-Lib-AI-Rules-Sync/1.0)"

# Required upstream sources (failure aborts sync to prevent partial rulesets).
REQUIRED_URLS = {
    "v2fly_meta_ai": "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/meta-ai",
    "v2fly_google": "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/google-deepmind",
    "v2fly_openai": "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/openai",
    "v2fly_anthropic": "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/anthropic",
    "metacubex_meta_ai": "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/meta-ai.list",
    "metacubex_gemini": "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/google-gemini.list",
    "metacubex_openai": "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/openai.list",
    "metacubex_anthropic": "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/anthropic.list",
    "vpsdance_meta_ai": "https://raw.githubusercontent.com/VPSDance/ai-proxy-rules/main/rules/surge/meta-ai.list",
    "vpsdance_google_ai": "https://raw.githubusercontent.com/VPSDance/ai-proxy-rules/main/rules/surge/google-ai.list",
    "vpsdance_openai": "https://raw.githubusercontent.com/VPSDance/ai-proxy-rules/main/rules/surge/openai.list",
    "vpsdance_anthropic": "https://raw.githubusercontent.com/VPSDance/ai-proxy-rules/main/rules/surge/anthropic.list",
    "openai_voice_json": "https://openai.com/chatgpt-voice.json",
}

# Optional community/reference upstreams (log warning and continue on error).
OPTIONAL_URLS = {
    "dler_ai_suite": "https://raw.githubusercontent.com/dler-io/Rules/main/Surge/Surge%203/Provider/AI%20Suite.list",
    "rulego_ai": "https://raw.githubusercontent.com/ConnersHua/RuleGo/master/Surge/Ruleset/Extra/AI.list",
    "xiaolai_anthropic": "https://raw.githubusercontent.com/xiaolai/anthropic-claude-surge-rules-set/main/anthropic.list",
    "as9929_meta_ai": "https://raw.githubusercontent.com/AS9929/surge-rules/main/meta-ai.list",
    "as9929_gemini": "https://raw.githubusercontent.com/AS9929/surge-rules/main/gemini.list",
    "as9929_chatgpt": "https://raw.githubusercontent.com/AS9929/surge-rules/main/chatgpt.list",
    "as9929_claude": "https://raw.githubusercontent.com/AS9929/surge-rules/main/claude.list",
    "sukka_ai_ip": "https://ruleset.skk.moe/List/ip/ai.conf",
    "bm7_openai": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/OpenAI/OpenAI.list",
    "bm7_gemini": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/Gemini/Gemini.list",
    "bm7_claude": "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/Claude/Claude.list",
    "acl4ssr_openai": "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/OpenAi.list",
    "acl4ssr_gemini": "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Gemini.list",
    "acl4ssr_claude": "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/Claude.list",
}

# Broad shared domains excluded so non-AI traffic does not leak to US residential egress.
# Exact match only: service-specific subdomains (e.g. auth.meta.com, chatgpt.livekit.cloud) remain allowed.
SHARED_DOMAIN_BLACKLIST = frozenset({
    "auth0.com",
    "stripe.com",
    "js.stripe.com",
    "api.stripe.com",
    "hooks.stripe.com",
    "m.stripe.network",
    "sentry.io",
    "us.sentry.io",
    "datadoghq.com",
    "browser-intake-datadoghq.com",
    "rum.browser-intake-datadoghq.com",
    "intercom.io",
    "api-iam.intercom.io",
    "intercomcdn.com",
    "statsigapi.net",
    "api.statsig.com",
    "events.statsigapi.net",
    "featuregates.org",
    "identrust.com",
    "algolia.net",
    "launchdarkly.com",
    "observeit.net",
    "segment.io",
    "challenges.cloudflare.com",
    "static.cloudflareinsights.com",
    "ct.sendgrid.net",
    "humb.apple.com",
    "time.apple.com",
    "livekit.cloud",
    "storage.googleapis.com",
    "apis.google.com",
    "play.google.com",
    "google.com",
    "www.google.com",
    "gstatic.com",
    "www.gstatic.com",
    "ssl.gstatic.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "maps.googleapis.com",
    "maps.gstatic.com",
    "lh3.google.com",
    "lh3.googleusercontent.com",
    "lh5.googleusercontent.com",
    "ogs.google.com",
    "csp.withgoogle.com",
    "content-autofill.googleapis.com",
    "jnn-pa.googleapis.com",
    "optimizationguide-pa.googleapis.com",
    "streetviewpixels-pa.googleapis.com",
    "encrypted-tbn0.gstatic.com",
    "encrypted-tbn1.gstatic.com",
    "encrypted-tbn2.gstatic.com",
    "encrypted-tbn3.gstatic.com",
    "facebook.com",
    "www.facebook.com",
    "web.facebook.com",
    "graph.facebook.com",
    "connect.facebook.net",
    "fbcdn.net",
    "fbsbx.com",
    "instagram.com",
    "www.instagram.com",
    "cdninstagram.com",
    "whatsapp.com",
    "whatsapp.net",
    "oculus.com",
    "oculuscdn.com",
    "threads.net",
    "meta.com",
    "www.meta.com",
})

ALLOWED_KEYWORDS = {
    "ChatGPT": frozenset({"openai", "chatgpt-async-webps-prod"}),
}

ALLOWED_ASNS = {
    "ChatGPT-IP": frozenset({"401518"}),
    "Claude-IP": frozenset({"399358"}),
}

DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$")

# Verified production seeds covering newly launched hosts not yet in every upstream.
CURATED_DOMAINS: dict[str, dict[str, tuple[str, ...]]] = {
    "Muse": {
        "suffix": (
            "muse.ai",
            "meta.ai",
            "metaaivm.com",
            "metaaiusercontent.com",
            "ecto1usercontent.com",
            "meta-agents-apps.workers.dev",
            "ai.meta.com",
            "aidemos.meta.com",
            "imagine.meta.com",
            "auth.meta.com",
            "atmeta.com",
            "llama.com",
            "llamameta.net",
            "vibes.ai",
        ),
        "exact": (
            "accountscenter.meta.com",
            "ai.developer.meta.com",
            "llama.developer.meta.com",
            "developer.meta.com",
        ),
        "keyword": (),
    },
    "Gemini": {
        "suffix": (
            "gemini.google",
            "gemini.google.com",
            "gemini.gstatic.com",
            "bard.google.com",
            "aistudio.google.com",
            "ai.studio",
            "ai.google.dev",
            "makersuite.google.com",
            "generativeai.google",
            "generativelanguage.googleapis.com",
            "geller-pa.googleapis.com",
            "proactivebackend-pa.googleapis.com",
            "robinfrontend-pa.googleapis.com",
            "aisandbox-pa.googleapis.com",
            "deepmind.com",
            "deepmind.google",
            "gemma.ai",
            "g.ai",
            "notebooklm.google",
            "notebooklm.google.com",
            "notebooklm.cloud.google.com",
            "notebook.google",
            "notebook.google.com",
            "labstailwind.pa.googleapis.com",
            "antigravity.google",
            "antigravity.google.com",
            "antigravity-unleash.goog",
            "cloudcode-pa.googleapis.com",
            "daily-cloudcode-pa.googleapis.com",
            "daily-cloudcode-pa.sandbox.googleapis.com",
            "aicode.googleapis.com",
            "aida.googleapis.com",
            "jules.google",
            "jules.google.com",
            "labs.google",
            "labs.google.com",
            "flow.google",
            "flow.google.com",
            "opal.goog",
            "opal.google",
            "opal.google.com",
            "opal.withgoogle.com",
            "stitch.withgoogle.com",
            "colab.google",
            "colab.research.google.com",
            "colab.googleusercontent.com",
        ),
        "exact": (
            "bard.datacommons.org",
            "geminiweb-pa.clients.google.com",
            "geminiweb-pa.clients6.google.com",
            "alkalicore-pa.clients.google.com",
            "alkalicore-pa.clients6.google.com",
            "alkalimakersuite-pa.clients.google.com",
            "alkalimakersuite-pa.clients6.google.com",
            "webchannel-alkalimakersuite-pa.clients.google.com",
            "webchannel-alkalimakersuite-pa.clients6.google.com",
            "waa-pa.clients6.google.com",
            "appsgenaiserver-pa.clients.google.com",
            "appsgenaiserver-pa.clients6.google.com",
            "appsgenaiserver-pa.googleapis.com",
            "cloudaicompanion.googleapis.com",
            "notebooklm-pa.googleapis.com",
            "notebooklm.googleapis.com",
            "aicode.clients.google.com",
            "aicode.clients6.google.com",
            "antigravity-pa.googleapis.com",
            "antigravity.googleapis.com",
            "antigravity.static.usercontent.goog",
            "generativelanguage.mtls.googleapis.com",
            "jules.googleapis.com",
            "appcatalyst.pa.googleapis.com",
        ),
        "keyword": (),
    },
    "ChatGPT": {
        "suffix": (
            "chatgpt.com",
            "chatgpt.site",
            "chat.com",
            "openai.com",
            "openai.org",
            "openaifoundation.org",
            "openaimerge.com",
            "oaistatic.com",
            "oaistatsig.com",
            "oaiusercontent.com",
            "sora.com",
            "searchgpt.com",
            "crixet.com",
            "ai.com",
            "chatgpt.livekit.cloud",
            "host.livekit.cloud",
            "turn.livekit.cloud",
            "openai.com.cdn.cloudflare.net",
            "openaiapi-site.azureedge.net",
            "openaicom.imgix.net",
        ),
        "exact": (
            "openai-api.arkoselabs.com",
            "client-api.arkoselabs.com",
            "openaiassets.blob.core.windows.net",
            "openaicom-api-bdcpf8c6d2e9atf6.z01.azurefd.net",
            "openaicomproductionae4b.blob.core.windows.net",
            "production-openaicom-storage.azureedge.net",
            "cdn.workos.com",
            "forwarder.workos.com",
            "frontend-apps-multi-region.workos.com",
            "images.workoscdn.com",
            "setup.workos.com",
            "workos.imgix.net",
            "o207216.ingest.sentry.io",
            "o207216.ingest.us.sentry.io",
            "o33249.ingest.sentry.io",
            "o33249.ingest.us.sentry.io",
            "realtime.chatgpt-staging.com",
        ),
        "keyword": (
            "openai",
            "chatgpt-async-webps-prod",
        ),
    },
    "Claude": {
        "suffix": (
            "claude.ai",
            "claude.com",
            "claude.app",
            "claude.dev",
            "claude.new",
            "claude.site",
            "clau.de",
            "anthropic.com",
            "anthropic.com.cn",
            "anthropic.team",
            "ant.dev",
            "antspace.dev",
            "claudeusercontent.com",
            "claudeassets.com",
            "claudeacademy.com",
            "claudemcpclient.com",
            "claudemcpcontent.com",
            "claudepages.dev",
            "claudestudio.com",
            "chatbotclaude.com",
            "modelcontextprotocol.io",
            "modelcontextprotocol.com",
            "modelcontextprotocol.net",
            "modelcontextprotocol.org",
        ),
        "exact": (
            "anthropic.auth0.com",
            "anthropic-com.ghost.io",
            "anthropic.com.cdn.cloudflare.net",
            "servd-anthropic-website.b-cdn.net",
            "cdn.growthbook.io",
            "cdn.usefathom.com",
            "o1158394.ingest.us.sentry.io",
            "http-intake.logs.us5.datadoghq.com",
            "browser-intake-us5-datadoghq.com",
        ),
        "keyword": (),
    },
}

CURATED_IPS: dict[str, tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]] = {
    "ChatGPT-IP": (
        ("199.47.142.0/23", "24.199.123.28/32", "64.23.132.171/32"),
        ("2604:f20::/32",),
        ("401518",),
    ),
    "Claude-IP": (
        ("160.79.104.0/21", "153.61.224.0/22"),
        ("2607:6bc0::/32",),
        ("399358",),
    ),
}

DOMAIN_DESCS = {
    "Muse": "Meta Muse / Meta AI / Llama 域名规则集（自动汇总 v2fly、MetaCubeX、VPSDance 等上游，纯域名无共享公共域名误伤）",
    "Gemini": "Google Gemini / AI Studio / DeepMind / NotebookLM / Antigravity 域名规则集（自动汇总多上游并置于 Google 规则前）",
    "ChatGPT": "OpenAI / ChatGPT / Sora / Codex 域名规则集（自动汇总多上游并剔除宽泛共享第三方域名）",
    "Claude": "Anthropic / Claude / Claude Code / MCP 域名规则集（自动汇总多上游并剔除宽泛共享第三方域名）",
}

IP_DESCS = {
    "ChatGPT-IP": "OpenAI 官方 ChatGPT Voice IP 与 AS401518 IP/ASN 规则集（自动同步 openai.com/chatgpt-voice.json，统一带 no-resolve）",
    "Claude-IP": "Anthropic 官方 AS399358 IPv4/IPv6 与 ASN 规则集（自动合并重叠网段，统一带 no-resolve）",
}

MIN_COUNTS = {
    "Muse": 12,
    "Gemini": 45,
    "ChatGPT": 25,
    "Claude": 25,
    "ChatGPT-IP": 500,
    "Claude-IP": 3,
}


class Bucket:
    """Mutable container for parsed domain, keyword, IP, and ASN rules."""

    def __init__(self) -> None:
        self.exact: set[str] = set()
        self.suffix: set[str] = set()
        self.keyword: set[str] = set()
        self.v4: list[ipaddress.IPv4Network] = []
        self.v6: list[ipaddress.IPv6Network] = []
        self.asns: set[str] = set()

    def add_exact(self, value: str) -> None:
        dom = value.strip().lower().rstrip(".")
        if DOMAIN_RE.fullmatch(dom) and dom not in SHARED_DOMAIN_BLACKLIST:
            self.exact.add(dom)

    def add_suffix(self, value: str) -> None:
        dom = value.strip().lower().lstrip(".").rstrip(".")
        if DOMAIN_RE.fullmatch(dom) and dom not in SHARED_DOMAIN_BLACKLIST:
            self.suffix.add(dom)

    def add_keyword(self, value: str, service: str) -> None:
        kw = value.strip().lower()
        if kw in ALLOWED_KEYWORDS.get(service, frozenset()):
            self.keyword.add(kw)

    def add_cidr(self, value: str) -> None:
        text = value.strip()
        try:
            net = ipaddress.ip_network(text, strict=False)
        except ValueError:
            return
        if isinstance(net, ipaddress.IPv4Network):
            self.v4.append(net)
        else:
            self.v6.append(net)

    def add_asn(self, value: str) -> None:
        asn = value.strip()
        if asn.isdigit():
            self.asns.add(asn)


def covered_by_suffix(domain: str, suffix_set: set[str]) -> bool:
    parts = domain.split(".")
    for i in range(len(parts)):
        if ".".join(parts[i:]) in suffix_set:
            return True
    return False


def parse_v2fly(content: str, bucket: Bucket, service: str) -> None:
    for raw_line in content.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        token = line.split()[0].lower()
        if token.startswith(("include:", "regexp:")):
            continue
        if token.startswith("full:"):
            bucket.add_exact(token.removeprefix("full:"))
        elif token.startswith("keyword:"):
            bucket.add_keyword(token.removeprefix("keyword:"), service)
        else:
            bucket.add_suffix(token.removeprefix("domain:"))


def parse_metacubex(content: str, bucket: Bucket) -> None:
    for raw_line in content.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        if line.startswith("+."):
            bucket.add_suffix(line[2:])
        elif line.startswith("."):
            bucket.add_suffix(line[1:])
        else:
            bucket.add_exact(line)


def parse_classical(content: str, bucket: Bucket, service: str) -> None:
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 2:
            continue
        rule_type = parts[0].upper()
        value = parts[1]
        if rule_type == "DOMAIN":
            bucket.add_exact(value)
        elif rule_type == "DOMAIN-SUFFIX":
            bucket.add_suffix(value)
        elif rule_type == "DOMAIN-KEYWORD":
            bucket.add_keyword(value, service)
        elif rule_type in ("IP-CIDR", "IP-CIDR6"):
            bucket.add_cidr(value)
        elif rule_type == "IP-ASN":
            bucket.add_asn(value)


def parse_dler_ai_suite(content: str, buckets: dict[str, Bucket], ip_buckets: dict[str, Bucket]) -> None:
    section = ""
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("# >"):
            section = line.removeprefix("# >").strip()
            continue
        if line.startswith("#"):
            continue
        if section == "Meta AI / Muse":
            parse_classical(line, buckets["Muse"], "Muse")
        elif section in ("ChatGPT / Codex", "ChatGPT API & CDN", "Sora"):
            parse_classical(line, buckets["ChatGPT"], "ChatGPT")
        elif section == "ChatGPT Voice":
            parse_classical(line, ip_buckets["ChatGPT-IP"], "ChatGPT")
        elif section == "Claude":
            parse_classical(line, buckets["Claude"], "Claude")
        elif section.startswith("Google ") and section != "Google Gemini shared dependencies":
            parse_classical(line, buckets["Gemini"], "Gemini")


def parse_rulego_ai(content: str, buckets: dict[str, Bucket]) -> None:
    section = ""
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#") and not line.startswith("# >"):
            section = line.lstrip("#").strip()
            continue
        if line.startswith("#"):
            continue
        if section == "Meta":
            parse_classical(line, buckets["Muse"], "Muse")
        elif section == "Google":
            parse_classical(line, buckets["Gemini"], "Gemini")
        elif section == "OpenAI":
            parse_classical(line, buckets["ChatGPT"], "ChatGPT")
        elif section == "Anthropic":
            parse_classical(line, buckets["Claude"], "Claude")


def parse_openai_voice_json(content: str, ip_bucket: Bucket) -> None:
    data = json.loads(content)
    for item in data.get("prefixes", []):
        if not isinstance(item, dict):
            continue
        for key in ("ipv4Prefix", "ipv6Prefix"):
            prefix = item.get(key)
            if isinstance(prefix, str) and prefix:
                ip_bucket.add_cidr(prefix)


def parse_sukka_ai_ip(content: str, ip_buckets: dict[str, Bucket]) -> None:
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 2:
            continue
        rule_type = parts[0].upper()
        value = parts[1]
        if rule_type == "IP-ASN" and value == "399358":
            ip_buckets["Claude-IP"].add_asn(value)
        elif rule_type in ("IP-CIDR", "IP-CIDR6"):
            ip_buckets["ChatGPT-IP"].add_cidr(value)


def render_domain_ruleset(name: str, bucket: Bucket) -> str:
    # Keep core DOMAIN-SUFFIX rules explicit; only collapse child suffixes/exact hosts under a parent suffix.
    minimal_suffix = sorted(
        d for d in bucket.suffix
        if not any(d != parent and d.endswith(f".{parent}") for parent in bucket.suffix)
    )
    minimal_suffix_set = set(minimal_suffix)
    minimal_exact = sorted(d for d in bucket.exact if not covered_by_suffix(d, minimal_suffix_set))
    keywords = sorted(bucket.keyword)

    total = len(minimal_exact) + len(minimal_suffix) + len(keywords)
    if total < MIN_COUNTS[name]:
        raise ValueError(f"Sanity check failed for {name}: total={total} < {MIN_COUNTS[name]}")

    header = [
        f"# NAME: {name}",
        f"# DESC: {DOMAIN_DESCS[name]}",
        "# REPO: https://github.com/OrionG-hub/Script-Lib",
        f"# DOMAIN: {len(minimal_exact)}",
        f"# DOMAIN-SUFFIX: {len(minimal_suffix)}",
    ]
    if keywords:
        header.append(f"# DOMAIN-KEYWORD: {len(keywords)}")
    header.append(f"# TOTAL: {total}")

    body = [
        *[f"DOMAIN,{d}" for d in minimal_exact],
        *[f"DOMAIN-SUFFIX,{d}" for d in minimal_suffix],
        *[f"DOMAIN-KEYWORD,{k}" for k in keywords],
    ]
    return "\n".join([*header, "", *body, ""])


def render_ip_ruleset(name: str, bucket: Bucket) -> str:
    collapsed_v4 = list(ipaddress.collapse_addresses(bucket.v4))
    collapsed_v6 = list(ipaddress.collapse_addresses(bucket.v6))
    allowed_asns = ALLOWED_ASNS[name]
    asns = sorted(a for a in bucket.asns if a in allowed_asns)

    total = len(collapsed_v4) + len(collapsed_v6) + len(asns)
    if total < MIN_COUNTS[name]:
        raise ValueError(f"Sanity check failed for {name}: total={total} < {MIN_COUNTS[name]}")

    lines = [
        f"# NAME: {name}",
        f"# DESC: {IP_DESCS[name]}",
        "# REPO: https://github.com/OrionG-hub/Script-Lib",
        f"# IP-CIDR: {len(collapsed_v4)}",
        f"# IP-CIDR6: {len(collapsed_v6)}",
        f"# IP-ASN: {len(asns)}",
        f"# TOTAL: {total}",
        "",
        *[f"IP-CIDR,{net},no-resolve" for net in collapsed_v4],
        *[f"IP-CIDR6,{net},no-resolve" for net in collapsed_v6],
        *[f"IP-ASN,{asn},no-resolve" for asn in asns],
        "",
    ]
    return "\n".join(lines)


def fetch_optional_sources(urls: dict[str, str]) -> dict[str, str]:
    results: dict[str, str] = {}

    def _fetch(key: str, url: str) -> tuple[str, str | None, str | None]:
        try:
            text = fetch_text(
                url,
                user_agent=USER_AGENT,
                timeout=REQUEST_TIMEOUT,
                max_retries=MAX_RETRIES,
                max_redirects=MAX_REDIRECTS,
                max_bytes=MAX_BYTES,
            )
            return key, text, None
        except Exception as exc:  # noqa: BLE001
            return key, None, str(exc)

    with ThreadPoolExecutor(max_workers=min(len(urls), 6)) as pool:
        for key, text, err in pool.map(lambda kv: _fetch(kv[0], kv[1]), urls.items()):
            if err is not None:
                print(f"WARNING: optional source {key} skipped: {err}", file=sys.stderr)
            elif text is not None:
                results[key] = text
    return results


def write_if_changed(path: Path, content: str) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def build_all_rulesets(
    required: dict[str, str],
    optional: dict[str, str],
) -> dict[str, str]:
    domain_buckets = {name: Bucket() for name in ("Muse", "Gemini", "ChatGPT", "Claude")}
    ip_buckets = {name: Bucket() for name in ("ChatGPT-IP", "Claude-IP")}

    # Seed verified production entries first.
    for name, seeds in CURATED_DOMAINS.items():
        bucket = domain_buckets[name]
        for dom in seeds["suffix"]:
            bucket.add_suffix(dom)
        for dom in seeds["exact"]:
            bucket.add_exact(dom)
        for kw in seeds["keyword"]:
            bucket.add_keyword(kw, name)

    for name, (v4_list, v6_list, asn_list) in CURATED_IPS.items():
        bucket = ip_buckets[name]
        for cidr in v4_list:
            bucket.add_cidr(cidr)
        for cidr in v6_list:
            bucket.add_cidr(cidr)
        for asn in asn_list:
            bucket.add_asn(asn)

    # Core required upstreams.
    parse_v2fly(required["v2fly_meta_ai"], domain_buckets["Muse"], "Muse")
    parse_v2fly(required["v2fly_google"], domain_buckets["Gemini"], "Gemini")
    parse_v2fly(required["v2fly_openai"], domain_buckets["ChatGPT"], "ChatGPT")
    parse_v2fly(required["v2fly_anthropic"], domain_buckets["Claude"], "Claude")

    parse_metacubex(required["metacubex_meta_ai"], domain_buckets["Muse"])
    parse_metacubex(required["metacubex_gemini"], domain_buckets["Gemini"])
    parse_metacubex(required["metacubex_openai"], domain_buckets["ChatGPT"])
    parse_metacubex(required["metacubex_anthropic"], domain_buckets["Claude"])

    parse_classical(required["vpsdance_meta_ai"], domain_buckets["Muse"], "Muse")
    parse_classical(required["vpsdance_google_ai"], domain_buckets["Gemini"], "Gemini")
    parse_classical(required["vpsdance_openai"], domain_buckets["ChatGPT"], "ChatGPT")
    parse_classical(required["vpsdance_anthropic"], domain_buckets["Claude"], "Claude")
    parse_classical(required["vpsdance_openai"], ip_buckets["ChatGPT-IP"], "ChatGPT")
    parse_classical(required["vpsdance_anthropic"], ip_buckets["Claude-IP"], "Claude")

    parse_openai_voice_json(required["openai_voice_json"], ip_buckets["ChatGPT-IP"])

    # Optional enrichment & reference upstreams.
    if "dler_ai_suite" in optional:
        parse_dler_ai_suite(optional["dler_ai_suite"], domain_buckets, ip_buckets)
    if "rulego_ai" in optional:
        parse_rulego_ai(optional["rulego_ai"], domain_buckets)
    if "xiaolai_anthropic" in optional:
        parse_classical(optional["xiaolai_anthropic"], domain_buckets["Claude"], "Claude")
        parse_classical(optional["xiaolai_anthropic"], ip_buckets["Claude-IP"], "Claude")

    for prefix, service in (
        ("as9929_meta_ai", "Muse"),
        ("as9929_gemini", "Gemini"),
        ("as9929_chatgpt", "ChatGPT"),
        ("as9929_claude", "Claude"),
        ("bm7_openai", "ChatGPT"),
        ("bm7_gemini", "Gemini"),
        ("bm7_claude", "Claude"),
        ("acl4ssr_openai", "ChatGPT"),
        ("acl4ssr_gemini", "Gemini"),
        ("acl4ssr_claude", "Claude"),
    ):
        if prefix in optional:
            parse_classical(optional[prefix], domain_buckets[service], service)
            if service == "ChatGPT":
                parse_classical(optional[prefix], ip_buckets["ChatGPT-IP"], service)
            elif service == "Claude":
                parse_classical(optional[prefix], ip_buckets["Claude-IP"], service)

    if "sukka_ai_ip" in optional:
        parse_sukka_ai_ip(optional["sukka_ai_ip"], ip_buckets)

    outputs = {
        f"{name}.list": render_domain_ruleset(name, bucket)
        for name, bucket in domain_buckets.items()
    }
    for name, bucket in ip_buckets.items():
        outputs[f"{name}.list"] = render_ip_ruleset(name, bucket)
    return outputs


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Sync clean AI domain and IP rulesets.")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    args = parser.parse_args(argv)

    req_keys = list(REQUIRED_URLS.keys())
    req_texts = fetch_many_text(
        [REQUIRED_URLS[k] for k in req_keys],
        user_agent=USER_AGENT,
        timeout=REQUEST_TIMEOUT,
        max_retries=MAX_RETRIES,
        max_redirects=MAX_REDIRECTS,
        max_bytes=MAX_BYTES,
    )
    required = dict(zip(req_keys, req_texts))
    optional = fetch_optional_sources(OPTIONAL_URLS)

    outputs = build_all_rulesets(required, optional)
    statuses = []
    for filename, content in outputs.items():
        changed = write_if_changed(args.output_dir / filename, content)
        statuses.append(f"{filename}={'updated' if changed else 'unchanged'}")

    print(f"Sync complete ({dt.date.today()}): {', '.join(statuses)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
