/**
 * IPPure 纯净度检测面板脚本 (Surge)
 * https://my.ippure.com/v1/info
 */

const API_URL = "https://my.ippure.com/v1/info";

function safeDecodeComponent(s) {
  try {
    return decodeURIComponent(s);
  } catch (_) {
    return s;
  }
}

function normalizeArgValue(v) {
  if (typeof v === "boolean") return v ? "1" : "0";
  const s = String(v).trim();
  return s === "true" ? "1" : s === "false" ? "0" : s;
}

function parseArgs(raw) {
  const args = {};
  if (!raw) return args;
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (v === undefined || v === null) continue;
      args[k] = normalizeArgValue(v);
    }
    return args;
  }
  if (typeof raw !== "string") return args;
  for (const part of raw.split("&")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = safeDecodeComponent(part.slice(0, idx)).trim();
    if (key) args[key] = normalizeArgValue(safeDecodeComponent(part.slice(idx + 1)));
  }
  return args;
}

function countryCodeToFlag(code) {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return "";
  const upper = code.toUpperCase();
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65
  );
}

function getRiskMeta(score) {
  if (typeof score !== "number" || Number.isNaN(score)) {
    return { label: "未知", color: "#8E8E93", icon: "questionmark.circle.fill" };
  }
  if (score <= 15) {
    return { label: "极度纯净", color: "#22C55E", icon: "checkmark.shield.fill" };
  }
  if (score <= 30) {
    return { label: "纯净", color: "#34C759", icon: "checkmark.shield.fill" };
  }
  if (score <= 50) {
    return { label: "中等风险", color: "#F59E0B", icon: "exclamationmark.shield.fill" };
  }
  if (score <= 75) {
    return { label: "较高风险", color: "#F97316", icon: "exclamationmark.shield.fill" };
  }
  return { label: "极高风险", color: "#EF4444", icon: "xmark.shield.fill" };
}

function formatLocation(data, flag) {
  const parts = [];
  if (data.country) parts.push(data.country);
  const locality = data.city || data.region;
  if (locality && locality !== data.country) parts.push(locality);
  const text = parts.join(" · ") || data.countryCode || "未知";
  return flag ? `${flag} ${text}` : text;
}

function formatAttributes(data) {
  const attrs = [];
  if (typeof data.isResidential === "boolean") {
    attrs.push(data.isResidential ? "住宅 IP" : "机房 IP");
  }
  if (typeof data.isBroadcast === "boolean") {
    attrs.push(data.isBroadcast ? "广播 IP" : "原生 IP");
  }
  return attrs.length ? attrs.join(" · ") : "未知";
}

function getNodeName(callback) {
  if (typeof $httpAPI !== "function") {
    callback("");
    return;
  }
  $httpAPI("GET", "/v1/requests/recent", null, (res) => {
    const requests = res && Array.isArray(res.requests) ? res.requests : [];
    const hit = requests.find((item) => {
      const url = (item && (item.URL || item.url)) || "";
      return url.includes("my.ippure.com/v1/info") || url.includes("my.ippure.com");
    });
    callback((hit && hit.policyName) || "");
  });
}

function failPanel(title, content) {
  const isPanelEnv =
    typeof $environment !== "undefined" &&
    Boolean($environment["surge-version"] || $environment["stash-version"]);
  if (!isPanelEnv && typeof $notification !== "undefined") {
    $notification.post(title, content, "");
  }
  $done({
    title,
    content,
    icon: "exclamationmark.triangle.fill",
    "icon-color": "#EF4444",
    backgroundColor: "#EF4444",
  });
}

function main() {
  const args = parseArgs(typeof $argument !== "undefined" ? $argument : "");
  const title = args.TITLE || "IPPure";
  const timeout = Math.min(14, Math.max(2, Number(args.TIMEOUT) || 8));
  const showTimezone = /^(?:1|true|yes|on)$/i.test(args.SHOW_TIMEZONE || "");

  $httpClient.get(
    {
      url: API_URL,
      timeout,
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache",
        "User-Agent": "Surge-IPPure/1.0",
      },
    },
    (error, response, body) => {
      if (error || !response || response.status !== 200) {
        const reason = error ? String(error) : `HTTP ${response ? response.status : "无响应"}`;
        failPanel(title, `检测失败：${reason}`);
        return;
      }

      let data;
      try {
        data = JSON.parse(body);
      } catch (_) {
        failPanel(title, "解析 IPPure 返回数据失败");
        return;
      }

      const risk = getRiskMeta(data.fraudScore);
      const scoreText = typeof data.fraudScore === "number" ? `${data.fraudScore}分` : "未知";
      const flag = countryCodeToFlag(data.countryCode);
      const shortAttrs = [
        typeof data.isResidential === "boolean" ? (data.isResidential ? "住宅" : "机房") : "",
        typeof data.isBroadcast === "boolean" ? (data.isBroadcast ? "广播" : "原生") : "",
      ].filter(Boolean);
      const summaryLine = [
        flag ? `${flag} ${data.ip || "未知"}` : data.ip || "未知",
        shortAttrs.join("·"),
      ]
        .filter(Boolean)
        .join(" · ");

      const asnText = data.asn
        ? `AS${data.asn}${data.asOrganization ? ` ${data.asOrganization}` : ""}`
        : data.asOrganization || "未知";

      getNodeName((nodeName) => {
        const lines = [summaryLine];
        if (nodeName) {
          lines.push(`节点：${nodeName}`);
        }
        lines.push(
          `位置：${formatLocation(data, flag)}`,
          `ASN：${asnText}`,
          `属性：${formatAttributes(data)}`,
          `风险：${scoreText}（${risk.label}）`
        );

        if (showTimezone && data.timezone) {
          lines.push(`时区：${data.timezone}`);
        }

        const panelTitle = `${title} · ${scoreText} (${risk.label})`;
        const isPanelEnv =
          typeof $environment !== "undefined" &&
          Boolean($environment["surge-version"] || $environment["stash-version"]);
        if (!isPanelEnv && typeof $notification !== "undefined") {
          $notification.post(panelTitle, summaryLine, lines.slice(1).join("\n"));
        }

        $done({
          title: panelTitle,
          content: lines.join("\n"),
          icon: risk.icon,
          "icon-color": risk.color,
          backgroundColor: risk.color,
        });
      });
    }
  );
}

main();
