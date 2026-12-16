#!/usr/bin/env python3
"""Render Loon (.plugin), Stash (.stoverride), and Shadowrocket (.module) from Surge .sgmodule."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
MODULE_ROOT = REPO_ROOT / "module"
RAW_MASTER_PREFIX = "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/"
SELF_JS_URL_RE = re.compile(
    r"https://raw\.githubusercontent\.com/OrionG-hub/Script-Lib/refs/heads/master/[^\s,\"']+?\.js(?:\?v=[A-Za-z0-9._-]+)?"
)

AMAP_PROFILE_JS_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/"
    "module/amap/surge/js/amap-profile-clean.js"
)
WECHAT_AD_JS_URL = (
    "https://raw.githubusercontent.com/OrionG-hub/Script-Lib/refs/heads/master/"
    "module/wechat/surge/js/wechat-ad.js"
)

LOON_ARGUMENTS: dict[str, list[str]] = {
    "Telegram302": [
        'CLIENT = select, "Reza", "Telegram", "Nagram", "Swiftgram", "Turrit", "iMe", "Nicegram", "Lingogram", tag = 目标客户端, desc = 选择跳转客户端（Telegram 不重定向）',
    ],
    "IPPure": [
        'TITLE = input, "IPPure", tag = 标题名称, desc = 自定义显示标题',
        'TIMEOUT = input, "8", tag = 超时秒数, desc = 请求超时秒数（默认 8）',
        "SHOW_TIMEZONE = switch, false, tag = 显示时区, desc = 是否显示 IP 所在时区",
    ],
}

STASH_TILE_CONFIG: dict[str, dict[str, str]] = {
    "IPPure": {
        "name": "IPPure",
        "interval": "3600",
        "title": "IPPure",
        "content": "点击刷新 IP 纯净度",
        "icon": "checkmark.shield.fill",
        "backgroundColor": "#34C759",
        "timeout": "15",
        "argument": "TITLE=IPPure&TIMEOUT=8&SHOW_TIMEZONE=0",
    }
}

META_RE = re.compile(r"^#!([A-Za-z0-9_-]+)\s*=\s*(.*)$")
SECTION_RE = re.compile(r"^\[(.+)\]\s*$")
SCRIPT_LINE_RE = re.compile(r"^(.+?)\s*=\s*(.+)$")


def write_if_changed(path: Path, content: str) -> bool:
    """Write UTF-8 file only when content differs."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def parse_sgmodule(text: str) -> tuple[dict[str, str], dict[str, list[str]]]:
    """Parse #! metadata and [Section] blocks from a Surge .sgmodule file."""
    meta: dict[str, str] = {}
    sections: dict[str, list[str]] = {}
    current: str | None = None

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") and not line.startswith("#!"):
            continue
        if current is None and (m := META_RE.match(line)):
            meta[m.group(1)] = m.group(2).strip()
            continue
        if m := SECTION_RE.match(line):
            current = m.group(1).strip()
            sections.setdefault(current, [])
            continue
        if current is not None:
            sections[current].append(line)

    return meta, sections


def split_kv_fields(rhs: str) -> list[tuple[str, str]]:
    """Split comma-separated key=value pairs while respecting double quotes."""
    parts: list[str] = []
    buf: list[str] = []
    in_quotes = False
    escaped = False

    for ch in rhs:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if ch == "\\" and in_quotes:
            buf.append(ch)
            escaped = True
            continue
        if ch == '"':
            in_quotes = not in_quotes
            buf.append(ch)
            continue
        if ch == "," and not in_quotes:
            parts.append("".join(buf).strip())
            buf = []
            continue
        buf.append(ch)
    if buf:
        parts.append("".join(buf).strip())

    result: list[tuple[str, str]] = []
    for part in parts:
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        result.append((k.strip(), v.strip().strip('"')))
    return result


def parse_script_line(line: str) -> dict[str, str]:
    """Parse a Surge [Script] line into a dictionary of attributes."""
    m = SCRIPT_LINE_RE.match(line)
    if not m:
        return {}
    name = m.group(1).strip()
    attrs = dict(split_kv_fields(m.group(2)))
    attrs["name"] = name
    return attrs


def parse_map_local_line(line: str) -> tuple[str, str]:
    """Extract (pattern, data_value) from a Surge [Map Local] line."""
    pattern = line.split(None, 1)[0]
    m = re.search(r'\bdata="((?:\\.|[^"])*)"', line)
    data = m.group(1).replace('\\"', '"') if m else ""
    return pattern, data


def parse_mitm_hosts(lines: list[str]) -> list[str]:
    """Extract hostnames from Surge [MITM] section."""
    hosts: list[str] = []
    for line in lines:
        if not line.lower().startswith("hostname"):
            continue
        _, rhs = line.split("=", 1)
        rhs = rhs.replace("%APPEND%", "").replace("%INSERT%", "")
        for h in rhs.split(","):
            item = h.strip()
            if item and item not in hosts:
                hosts.append(item)
    return hosts


def strip_surge_rule_flags(rule: str) -> str:
    """Remove Surge-only rule flags (,extended-matching, ,pre-matching)."""
    rule = re.sub(r",\s*extended-matching\b", "", rule, flags=re.IGNORECASE)
    rule = re.sub(r",\s*pre-matching\b", "", rule, flags=re.IGNORECASE)
    return rule


def versioned_script_url(url: str, repo_root: Path = REPO_ROOT) -> str:
    """Append ?v=<sha256[:8]> to self-hosted JS URLs when the target file exists."""
    base_url = re.sub(r"\?v=[A-Za-z0-9._-]+$", "", url)
    if not base_url.startswith(RAW_MASTER_PREFIX):
        return url
    rel_path = base_url.removeprefix(RAW_MASTER_PREFIX)
    root_resolved = repo_root.resolve()
    target = (root_resolved / rel_path).resolve()
    try:
        target.relative_to(root_resolved)
    except ValueError:
        return url
    if not target.is_file():
        return url
    digest = hashlib.sha256(target.read_bytes()).hexdigest()[:8]
    return f"{base_url}?v={digest}"


def stamp_script_urls(text: str, repo_root: Path = REPO_ROOT) -> str:
    """Update all self-hosted JS URLs in text with content-hash ?v= parameters."""
    return SELF_JS_URL_RE.sub(lambda m: versioned_script_url(m.group(0), repo_root), text)


def stamp_sgmodule_script_versions(sgmodule_path: Path, repo_root: Path = REPO_ROOT) -> bool:
    """Stamp self-hosted JS script-path URLs in a Surge .sgmodule file."""
    content = sgmodule_path.read_text(encoding="utf-8")
    return write_if_changed(sgmodule_path, stamp_script_urls(content, repo_root))


def resolve_custom_mock_script(pattern: str, repo_root: Path = REPO_ROOT) -> tuple[str, str] | None:
    """Map non-{} Map Local patterns to self-hosted http-request short-circuit scripts."""
    if "task-platform" in pattern:
        return "高德任务平台拦截", versioned_script_url(AMAP_PROFILE_JS_URL, repo_root)
    if "getappmsgad" in pattern:
        return "微信公众号文章广告拦截", versioned_script_url(WECHAT_AD_JS_URL, repo_root)
    return None


def yaml_str(val: str) -> str:
    """Encode string as a safe single-line YAML double-quoted literal."""
    return json.dumps(val, ensure_ascii=False)


def render_loon(
    base_name: str,
    meta: dict[str, str],
    sections: dict[str, list[str]],
    repo_root: Path = REPO_ROOT,
) -> str:
    """Render Loon .plugin content from parsed Surge module."""
    lines: list[str] = []
    for key in ("name", "desc", "author", "icon", "homepage", "openUrl"):
        if meta.get(key):
            lines.append(f"#!{key} = {meta[key]}")
    if meta.get("category"):
        lines.append(f"#!tag = {meta['category']}")
    lines.append("#!system = iOS,iPadOS,macOS")
    if meta.get("date"):
        lines.append(f"#!date = {meta['date']}")

    if base_name in LOON_ARGUMENTS:
        lines.extend(["", "[Argument]", *LOON_ARGUMENTS[base_name]])

    rules = [strip_surge_rule_flags(r) for r in sections.get("Rule", [])]
    if rules:
        lines.extend(["", "[Rule]", *rules])

    rewrites: list[str] = []
    for item in sections.get("URL Rewrite", []):
        rewrites.append(re.sub(r"\breject-tinygif\b", "reject-img", item, flags=re.IGNORECASE))
    for item in sections.get("Body Rewrite", []):
        m = re.match(r"^http-response-jq\s+(\S+)\s+(.+)$", item)
        if m:
            rewrites.append(f"{m.group(1)} response-body-json-jq {m.group(2)}")
        else:
            rewrites.append(item)

    extra_mock_scripts: list[str] = []
    for item in sections.get("Map Local", []):
        pattern, data = parse_map_local_line(item)
        if data == "{}":
            rewrites.append(f"{pattern} - reject-dict")
        else:
            resolved = resolve_custom_mock_script(pattern, repo_root)
            if resolved:
                tag, url = resolved
                extra_mock_scripts.append(
                    f"http-request {pattern} script-path={url}, timeout=5, tag={tag}"
                )

    if rewrites:
        lines.extend(["", "[Rewrite]", *rewrites])

    scripts: list[str] = [*extra_mock_scripts]
    for raw in sections.get("Script", []):
        s = parse_script_line(raw)
        if not s:
            continue
        stype = s.get("type", "")
        name = s["name"]
        url = s["script-path"]
        timeout = s.get("timeout")

        if stype == "generic":
            opts = [f"script-path={url}"]
            if timeout:
                opts.append(f"timeout={timeout}")
            opts.extend([
                "tag=IPPure 纯净度检测",
                "img-url=checkmark.shield.fill.system",
                "argument=[{TITLE},{TIMEOUT},{SHOW_TIMEZONE}]",
            ])
            scripts.append(f"generic {', '.join(opts)}")
            continue

        opts = [f"script-path={url}"]
        if stype == "http-response" and s.get("requires-body") == "true":
            opts.append("requires-body=true")
        if timeout:
            opts.append(f"timeout={timeout}")
        opts.append(f"tag={name}")
        if base_name == "Telegram302":
            opts.append("argument=[{CLIENT}]")
        scripts.append(f"{stype} {s['pattern']} {', '.join(opts)}")

    if scripts:
        lines.extend(["", "[Script]", *scripts])

    hosts = parse_mitm_hosts(sections.get("MITM", []))
    if hosts:
        lines.extend(["", "[MITM]", f"hostname = {', '.join(hosts)}"])

    lines.append("")
    return "\n".join(lines)


def render_stash(
    base_name: str,
    meta: dict[str, str],
    sections: dict[str, list[str]],
    repo_root: Path = REPO_ROOT,
) -> str:
    """Render Stash .stoverride (YAML) content from parsed Surge module."""
    lines: list[str] = []
    for key in ("name", "desc", "author", "category", "icon", "homepage", "openUrl", "date"):
        if meta.get(key):
            lines.append(f"{key}: {yaml_str(meta[key])}")

    stash_rules: list[str] = []
    for raw in sections.get("Rule", []):
        r = strip_surge_rule_flags(raw)
        r = re.sub(r"\(PROTOCOL,UDP\)", "(NETWORK,UDP)", r, flags=re.IGNORECASE)
        r = re.sub(r"\bDEST-PORT\b", "DST-PORT", r, flags=re.IGNORECASE)
        r = re.sub(r"\bREJECT-NO-DROP\b", "REJECT", r, flags=re.IGNORECASE)
        stash_rules.append(f"  - {r}")
    if stash_rules:
        lines.extend(["", "rules:", *stash_rules])

    hosts = parse_mitm_hosts(sections.get("MITM", []))
    url_rewrites: list[str] = [
        re.sub(r"\breject-tinygif\b", "reject-img", item, flags=re.IGNORECASE)
        for item in sections.get("URL Rewrite", [])
    ]

    body_rewrites: list[str] = []
    for item in sections.get("Body Rewrite", []):
        m = re.match(r"^http-response-jq\s+(\S+)\s+(.+)$", item)
        if m:
            body_rewrites.append(f"{m.group(1)} response-jq {m.group(2)}")

    script_entries: list[dict[str, str]] = []
    providers: dict[str, str] = {}
    url_to_provider: dict[str, str] = {}

    def register_provider(preferred_name: str, url: str) -> str:
        if url in url_to_provider:
            return url_to_provider[url]
        provider_name = preferred_name
        if provider_name in providers and providers[provider_name] != url:
            provider_name = f"{preferred_name}_{len(providers) + 1}"
        providers[provider_name] = url
        url_to_provider[url] = provider_name
        return provider_name

    for item in sections.get("Map Local", []):
        pattern, data = parse_map_local_line(item)
        if data == "{}":
            url_rewrites.append(f"{pattern} - reject-dict")
        else:
            resolved = resolve_custom_mock_script(pattern, repo_root)
            if resolved:
                tag, url = resolved
                pname = register_provider(tag, url)
                script_entries.append({
                    "match": pattern,
                    "name": pname,
                    "type": "request",
                    "timeout": "5",
                })

    tile_block: list[str] = []
    for raw in sections.get("Script", []):
        s = parse_script_line(raw)
        if not s:
            continue
        stype = s.get("type", "")
        url = s["script-path"]

        if stype == "generic" and base_name in STASH_TILE_CONFIG:
            cfg = STASH_TILE_CONFIG[base_name]
            pname = register_provider(cfg["name"], url)
            tile_block = [
                "tiles:",
                f"  - name: {yaml_str(pname)}",
                f"    interval: {cfg['interval']}",
                f"    title: {yaml_str(cfg['title'])}",
                f"    content: {yaml_str(cfg['content'])}",
                f"    icon: {yaml_str(cfg['icon'])}",
                f"    backgroundColor: {yaml_str(cfg['backgroundColor'])}",
                f"    timeout: {cfg['timeout']}",
                f"    argument: {yaml_str(cfg['argument'])}",
            ]
            continue

        pname = register_provider(s["name"], url)
        entry: dict[str, str] = {
            "match": s["pattern"],
            "name": pname,
            "type": stype.replace("http-", ""),
        }
        if s.get("requires-body") == "true":
            entry["require-body"] = "true"
        if s.get("timeout"):
            entry["timeout"] = s["timeout"]
        if base_name == "Telegram302":
            entry["argument"] = "Reza"
        script_entries.append(entry)

    if hosts or url_rewrites or body_rewrites or script_entries:
        lines.extend(["", "http:"])
        if hosts:
            lines.append("  mitm:")
            for h in hosts:
                lines.append(f"    - {yaml_str(h)}")
        if url_rewrites:
            lines.append("  url-rewrite:")
            for rw in url_rewrites:
                lines.extend(["    - >-", f"      {rw}"])
        if body_rewrites:
            lines.append("  body-rewrite:")
            for br in body_rewrites:
                lines.extend(["    - >-", f"      {br}"])
        if script_entries:
            lines.append("  script:")
            for se in script_entries:
                lines.append(f"    - match: {yaml_str(se['match'])}")
                lines.append(f"      name: {yaml_str(se['name'])}")
                lines.append(f"      type: {se['type']}")
                if "require-body" in se:
                    lines.append(f"      require-body: {se['require-body']}")
                if "timeout" in se:
                    lines.append(f"      timeout: {se['timeout']}")
                if "argument" in se:
                    lines.append(f"      argument: {yaml_str(se['argument'])}")

    if tile_block:
        lines.extend(["", *tile_block])

    if providers:
        lines.extend(["", "script-providers:"])
        for pname, url in providers.items():
            lines.append(f"  {yaml_str(pname)}:")
            lines.append(f"    url: {yaml_str(url)}")
            lines.append("    interval: 86400")

    lines.append("")
    return "\n".join(lines)


def render_shadowrocket(meta: dict[str, str], sections: dict[str, list[str]]) -> str:
    """Render Shadowrocket .module content from parsed Surge module."""
    lines: list[str] = []
    for key in ("name", "desc", "author", "icon", "category", "homepage", "openUrl", "date", "arguments", "arguments-desc"):
        if meta.get(key):
            lines.append(f"#!{key}={meta[key]}")

    rules: list[str] = []
    for raw in sections.get("Rule", []):
        r = strip_surge_rule_flags(raw)
        r = re.sub(r"\bDEST-PORT\b", "DST-PORT", r, flags=re.IGNORECASE)
        r = re.sub(r"\bREJECT-NO-DROP\b", "REJECT", r, flags=re.IGNORECASE)
        rules.append(r)
    if rules:
        lines.extend(["", "[Rule]", *rules])

    url_rewrites: list[str] = [*sections.get("URL Rewrite", [])]
    custom_map_local: list[str] = []
    for item in sections.get("Map Local", []):
        pattern, data = parse_map_local_line(item)
        if data == "{}":
            url_rewrites.append(f"{pattern} - reject-dict")
        else:
            custom_map_local.append(re.sub(r"\s+status-code=\d+", "", item))

    if url_rewrites:
        lines.extend(["", "[URL Rewrite]", *url_rewrites])
    if sections.get("Body Rewrite"):
        lines.extend(["", "[Body Rewrite]", *sections["Body Rewrite"]])
    if custom_map_local:
        lines.extend(["", "[Map Local]", *custom_map_local])
    if sections.get("Panel"):
        lines.extend(["", "[Panel]", *sections["Panel"]])
    if sections.get("Script"):
        lines.extend(["", "[Script]", *sections["Script"]])
    if sections.get("MITM"):
        lines.extend(["", "[MITM]", *sections["MITM"]])

    lines.append("")
    return "\n".join(lines)


def sync_derived_from_sgmodule(sgmodule_path: Path, repo_root: Path = REPO_ROOT) -> dict[str, bool]:
    """Generate Loon, Stash, and Shadowrocket modules for a Surge .sgmodule."""
    resolved = sgmodule_path.resolve()
    module_root = (repo_root / "module").resolve()
    try:
        rel = resolved.relative_to(module_root)
    except ValueError:
        return {}

    if len(rel.parts) != 3 or rel.parts[1] != "surge" or resolved.suffix != ".sgmodule":
        return {}

    surge_changed = stamp_sgmodule_script_versions(resolved, repo_root)
    slug = rel.parts[0]
    base_name = resolved.stem
    meta, sections = parse_sgmodule(resolved.read_text(encoding="utf-8"))

    targets = {
        "loon": (
            repo_root / "module" / slug / "loon" / f"{base_name}.plugin",
            render_loon(base_name, meta, sections, repo_root),
        ),
        "stash": (
            repo_root / "module" / slug / "stash" / f"{base_name}.stoverride",
            render_stash(base_name, meta, sections, repo_root),
        ),
        "shadowrocket": (
            repo_root / "module" / slug / "shadowrocket" / f"{base_name}.module",
            render_shadowrocket(meta, sections),
        ),
    }

    result = {"surge": surge_changed}
    result.update({client: write_if_changed(out_path, content) for client, (out_path, content) in targets.items()})
    return result


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Generate Loon, Stash, and Shadowrocket modules from Surge modules.")
    parser.add_argument("sgmodules", nargs="*", type=Path, help="Optional specific .sgmodule paths.")
    args = parser.parse_args(argv)

    paths = args.sgmodules if args.sgmodules else sorted(MODULE_ROOT.glob("*/surge/*.sgmodule"))
    for p in paths:
        res = sync_derived_from_sgmodule(p)
        status = ", ".join(f"{k}={'updated' if v else 'unchanged'}" for k, v in res.items())
        print(f"{p.stem}: {status}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
