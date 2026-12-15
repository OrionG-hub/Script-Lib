/**
 * IPPure 纯净度检测面板脚本 (Surge)
 * 官方接口: https://my.ippure.com/v1/info
 */

const API_URL = "https://my.ippure.com/v1/info";

function parseArgs(raw) {
  const args = {};
  if (!raw || typeof raw !== "string") return args;
  for (const part of raw.split("&")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) args[key] = val;
  }
  return args;
}

function countryCodeToFlag(code) {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return "";
  return String.fromCodePoint(
    ...code
      .toUpperCase()
      .split("")
      .map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)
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

function formatLocation(data) {
  const flag = countryCodeToFlag(data.countryCode);
  const parts = [];
  if (data.country) parts.push(data.country);
  if (data.city && data.city !== data.country) parts.push(data.city);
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

function main() {
  const args = parseArgs(typeof $argument === "string" ? $argument : "");
  const title = args.TITLE || "IPPure";
  const timeout = Math.max(2, Number(args.TIMEOUT) || 8);
  const showTimezone = args.SHOW_TIMEZONE === "1";

  $httpClient.get(
    {
      url: API_URL,
      timeout,
      headers: {
        Accept: "application/json",
        "User-Agent": "Surge-IPPure/1.0",
      },
    },
    (error, response, body) => {
      if (error || !response || response.status !== 200) {
        const reason = error
          ? String(error)
          : `HTTP ${response ? response.status : "无响应"}`;
        $done({
          title,
          content: `检测失败：${reason}`,
          icon: "exclamationmark.triangle.fill",
          "icon-color": "#EF4444",
        });
        return;
      }

      let data;
      try {
        data = JSON.parse(body);
      } catch (e) {
        $done({
          title,
          content: "解析 IPPure 返回数据失败",
          icon: "exclamationmark.triangle.fill",
          "icon-color": "#EF4444",
        });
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

      const lines = [
        summaryLine,
        `位置：${formatLocation(data)}`,
        `ASN：${asnText}`,
        `属性：${formatAttributes(data)}`,
        `风险：${scoreText}（${risk.label}）`,
      ];

      if (showTimezone && data.timezone) {
        lines.push(`时区：${data.timezone}`);
      }

      $done({
        title: `${title} · ${scoreText} (${risk.label})`,
        content: lines.join("\n"),
        icon: risk.icon,
        "icon-color": risk.color,
      });
    }
  );
}

main();
