/**
 * Telegram302: Surge t.me -> Telegram 客户端重定向
 * 客户端名称由模块参数 CLIENT 通过 $argument 传入。
 * @author pandaX (Upstream) / Orion
 */

const SCHEME = {
  telegram: "tg",
  regram: "rg",
  nagram: "tg",
  swiftgram: "sg",
  turrit: "turrit",
  ime: "ime",
  nicegram: "ng",
  lingogram: "lingo",
};

const PASSTHROUGH_PATHS = new Set([
  "iv",
  "login",
  "bg",
  "confirmphone",
  "contact",
  "giftcode",
  "invoice",
  "m",
  "nft",
  "share",
  "s",
  "web",
]);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (_) {
    return value;
  }
}

function encodeSegment(value) {
  return encodeURIComponent(safeDecode(value));
}

function queryValue(query, key) {
  if (!query) return "";
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = query.match(new RegExp("(?:^|&)" + escapedKey + "=([^&]*)"));
  return match ? safeDecode(match[1].replace(/\+/g, " ")) : "";
}

function buildQuery(entries, rawQuery) {
  const seen = new Set(entries.map(([k]) => k));
  const pairs = entries.map(([k, v]) => `${k}=${encodeURIComponent(v)}`);

  if (rawQuery) {
    for (const part of rawQuery.split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const key = safeDecode(eq < 0 ? part : part.slice(0, eq));
      if (!key || seen.has(key)) continue;
      seen.add(key);
      pairs.push(part);
    }
  }

  return pairs.join("&");
}

function createDeepLink(scheme, path, query) {
  const parts = path.split("/").filter(Boolean);
  if (!parts[0]) return "";

  const head = parts[0];
  const headLower = head.toLowerCase();

  if (head[0] === "+" && head.length > 1) {
    return `${scheme}://join?invite=${encodeSegment(head.slice(1))}`;
  }
  if (headLower === "joinchat") {
    return parts[1] ? `${scheme}://join?invite=${encodeSegment(parts[1])}` : "";
  }
  if (headLower === "addstickers" || headLower === "addemoji") {
    return parts[1] ? `${scheme}://${headLower}?set=${encodeSegment(parts[1])}` : "";
  }
  if (headLower === "addlist" || headLower === "addtheme") {
    return parts[1] ? `${scheme}://${headLower}?slug=${encodeSegment(parts[1])}` : "";
  }
  if (headLower === "setlanguage") {
    return parts[1] ? `${scheme}://setlanguage?lang=${encodeSegment(parts[1])}` : "";
  }
  if (headLower === "proxy" || headLower === "socks") {
    return query ? `${scheme}://${headLower}?${query}` : "";
  }
  if (headLower === "share" && parts[1] && parts[1].toLowerCase() === "url") {
    const url = queryValue(query, "url");
    const text = queryValue(query, "text");
    const entries = [];
    if (url) entries.push(["url", url]);
    if (text) entries.push(["text", text]);
    return entries.length ? `${scheme}://msg_url?${buildQuery(entries, "")}` : "";
  }
  if (headLower === "c") {
    if (parts[1] && /^\d+$/.test(parts[1]) && parts[2] && /^\d+$/.test(parts[2])) {
      const entries = [["channel", parts[1]]];
      if (parts[3] && /^\d+$/.test(parts[3])) {
        entries.push(["thread", parts[2]], ["post", parts[3]]);
      } else {
        entries.push(["post", parts[2]]);
      }
      return `${scheme}://privatepost?${buildQuery(entries, query)}`;
    }
    return "";
  }

  if (PASSTHROUGH_PATHS.has(headLower) || !/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(head)) {
    return "";
  }

  const entries = [["domain", head]];
  if (parts.length === 2 && /^\d+$/.test(parts[1])) {
    entries.push(["post", parts[1]]);
  } else if (parts.length === 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
    entries.push(["thread", parts[1]], ["post", parts[2]]);
  } else if (parts.length === 2 && /^[a-zA-Z0-9_]{3,64}$/.test(parts[1])) {
    entries.push(["appname", parts[1]]);
  } else if (parts.length > 1) {
    return "";
  }

  return `${scheme}://resolve?${buildQuery(entries, query)}`;
}

const method = ($request.method || "GET").toUpperCase();
const match = $request.url.match(/^https?:\/\/(?:t\.me|telegram\.me)\/(.+)$/i);
const client = (typeof $argument === "string" ? $argument : "").trim().toLowerCase() || "telegram";
const scheme = SCHEME[client];

if (method !== "GET" || !match || client === "telegram" || !scheme) {
  $done({});
} else {
  let tail = match[1];
  const hashIndex = tail.indexOf("#");
  if (hashIndex >= 0) tail = tail.slice(0, hashIndex);

  const queryIndex = tail.indexOf("?");
  let path = queryIndex < 0 ? tail : tail.slice(0, queryIndex);
  const query = queryIndex < 0 ? "" : tail.slice(queryIndex + 1);

  if (/^s\//i.test(path)) path = path.slice(2);

  const location = createDeepLink(scheme, path, query);

  if (!location) {
    $done({});
  } else {
    $done({
      response: {
        status: 302,
        headers: {
          Location: location,
          "Cache-Control": "no-store, no-cache",
        },
        body: "",
      },
    });
  }
}
