/**
 * Telegram302: Surge t.me / telegram.me / telegram.dog -> 客户端重定向
 * @author pandaX (Upstream) / Orion
 */

const SCHEME = {
  telegram: "tg",
  reza: "regram",
  regram: "regram",
  rg: "regram",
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

const URL_RE = /^https?:\/\/(?:t\.me|telegram\.me|telegram\.dog)\/(.+)$/i;
const DIGITS_RE = /^\d+$/;
const PHONE_RE = /^\+\d{7,15}$/;
const USERNAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/;
const APPNAME_RE = /^[a-zA-Z0-9_]{3,64}$/;
const PREVIEW_PREFIX_RE = /^s\//i;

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
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const k = safeDecode(eq < 0 ? part : part.slice(0, eq));
    if (k === key) {
      return eq < 0 ? "" : safeDecode(part.slice(eq + 1).replace(/\+/g, " "));
    }
  }
  return "";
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

  if (PHONE_RE.test(head)) {
    return `${scheme}://resolve?phone=${encodeURIComponent(head.slice(1))}`;
  }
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
  if (headLower === "boost") {
    if (parts[1] && USERNAME_RE.test(parts[1])) {
      return `${scheme}://boost?domain=${encodeSegment(parts[1])}`;
    }
    const c = queryValue(query, "c");
    if (c && DIGITS_RE.test(c)) {
      return `${scheme}://boost?channel=${c}`;
    }
    const domain = queryValue(query, "domain");
    return domain && USERNAME_RE.test(domain) ? `${scheme}://boost?domain=${encodeSegment(domain)}` : "";
  }
  if (headLower === "share" && (!parts[1] || parts[1].toLowerCase() === "url")) {
    const url = queryValue(query, "url");
    const text = queryValue(query, "text");
    const entries = [];
    if (url) entries.push(["url", url]);
    if (text) entries.push(["text", text]);
    return entries.length ? `${scheme}://msg_url?${buildQuery(entries, "")}` : "";
  }
  if (headLower === "c") {
    if (parts[1] && DIGITS_RE.test(parts[1]) && parts[2] && DIGITS_RE.test(parts[2])) {
      const entries = [["channel", parts[1]]];
      if (parts[3] && DIGITS_RE.test(parts[3])) {
        entries.push(["thread", parts[2]], ["post", parts[3]]);
      } else {
        entries.push(["post", parts[2]]);
      }
      return `${scheme}://privatepost?${buildQuery(entries, query)}`;
    }
    return "";
  }

  if (PASSTHROUGH_PATHS.has(headLower) || !USERNAME_RE.test(head)) {
    return "";
  }

  const entries = [["domain", head]];
  if (parts.length === 2 && DIGITS_RE.test(parts[1])) {
    entries.push(["post", parts[1]]);
  } else if (parts.length === 3 && DIGITS_RE.test(parts[1]) && DIGITS_RE.test(parts[2])) {
    entries.push(["thread", parts[1]], ["post", parts[2]]);
  } else if (parts.length === 2 && APPNAME_RE.test(parts[1])) {
    entries.push(["appname", parts[1]]);
  } else if (parts.length > 1) {
    return "";
  }

  return `${scheme}://resolve?${buildQuery(entries, query)}`;
}

const method = ($request.method || "GET").toUpperCase();
const rawClient =
  typeof $argument === "string"
    ? $argument
    : $argument && typeof $argument === "object"
      ? $argument.CLIENT || $argument.client || ""
      : "";
const client = String(rawClient).trim().toLowerCase() || "reza";
const scheme = SCHEME[client];

if (method !== "GET" || client === "telegram" || !scheme) {
  $done({});
} else {
  const match = $request.url.match(URL_RE);
  if (!match) {
    $done({});
  } else {
    let tail = match[1];
    const hashIndex = tail.indexOf("#");
    if (hashIndex >= 0) tail = tail.slice(0, hashIndex);

    const queryIndex = tail.indexOf("?");
    let path = queryIndex < 0 ? tail : tail.slice(0, queryIndex);
    const query = queryIndex < 0 ? "" : tail.slice(queryIndex + 1);

    if (PREVIEW_PREFIX_RE.test(path)) path = path.slice(2);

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
}
