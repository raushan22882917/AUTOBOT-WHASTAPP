// Zero-dependency server: static pages + auth (signup/login) + Polymarket proxy + predictions.
// Run: node server.js   (Node 18+).   Production config via environment variables — see deploy/README.md
//   PORT=3000  HOST=127.0.0.1  DATA_DIR=./data  TRUST_PROXY=1 (behind Caddy/nginx)  COOKIE_SECURE=1 (force)  MAX_USERS=5000
//   Billing (see billing.js): RAZORPAY_KEY_ID  RAZORPAY_KEY_SECRET  RAZORPAY_WEBHOOK_SECRET  FREE_EMAILS=a@x.com,b@y.com
//                             PRICE_FIRST_PAISE=10000  PRICE_WEEK_PAISE=29900  CONTACT_EMAIL  BUSINESS_NAME   (no keys → app stays free)
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const predictor = require("./predictor");
const tracker = require("./tracker");
const createBilling = require("./billing");
const createMailer = require("./mailer");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";                 // loopback by default; a reverse proxy faces the internet
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
const FORCE_SECURE = process.env.COOKIE_SECURE === "1";
const MAX_USERS = Number(process.env.MAX_USERS) || 5000;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SECRET_FILE = path.join(DATA_DIR, "secret.key");
const GAMMA = "https://gamma-api.polymarket.com";             // public: read-only market data needs NO API key
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const WINDOWS = [5, 15, 30, 60];                              // allowed expiry windows (also bounds cache size)

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, "[]", { mode: 0o600 });
let SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  SECRET = fs.readFileSync(SECRET_FILE, "utf8").trim();
}
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- users ----------
const readUsers = () => JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
const writeUsers = (u) => {
  const tmp = USERS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(u, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
};
const billing = createBilling({ DATA_DIR, readUsers, writeUsers, log });
const mailer = createMailer({ log });
// scrypt runs off the event loop; the number of concurrent hashes is capped so logins can't exhaust CPU/RAM.
let hashing = 0;
const scrypt = (pw, salt) =>
  new Promise((resolve, reject) => {
    if (hashing >= 4) return reject(Object.assign(new Error("busy"), { code: 503 }));
    hashing++;
    crypto.scrypt(pw, salt, 64, (e, k) => { hashing--; e ? reject(e) : resolve(k); });
  });
const DUMMY = { salt: "0".repeat(32), hash: "0".repeat(128) };   // equalises timing for unknown emails
async function verifyPassword(pw, user) {
  const u = user || DUMMY;
  const a = await scrypt(pw, u.salt), b = Buffer.from(u.hash, "hex");
  return !!user && a.length === b.length && crypto.timingSafeEqual(a, b);
}
const COMMON = new Set(["password", "12345678", "123456789", "1234567890", "qwertyuiop", "password1", "iloveyou1", "11111111", "00000000", "abcd1234", "qwerty123", "password123", "admin1234", "letmein123"]);

const passwordError = (pw, em) =>
  pw.length < 8 || pw.length > 128 ? "Password must be 8–128 characters."
  : new Set(pw).size < 4 || COMMON.has(pw.toLowerCase()) || pw.toLowerCase() === em ? "That password is too easy to guess. Choose another." : null;

// ---------- request info, rate limits ----------
// TRUST_PROXY=1 means "a reverse proxy (Caddy) is the ONLY way to reach this process" — true in Docker with no published port,
// or when bound to 127.0.0.1. Never set it if the port is reachable from the internet, or X-Forwarded-* could be forged.
const clientIp = (req) => {
  if (TRUST_PROXY) {
    const xff = (req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];                   // the entry appended by OUR proxy
  }
  return req.socket.remoteAddress || "";
};
const isHttps = (req) => FORCE_SECURE || (TRUST_PROXY && req.headers["x-forwarded-proto"] === "https") || !!req.socket.encrypted;
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now); buckets.set(key, arr);
  return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > 3600_000) buckets.delete(k); }, 60_000).unref();
// Lockouts: 8 bad passwords from one IP for one email, or 40 across all IPs. (Keyed on IP too so a stranger can't lock YOU out.)
const failed = new Map();
const bump = (k) => { const f = failed.get(k); const live = f && f.until > Date.now(); const n = live ? f.n + 1 : 1; failed.set(k, { n, until: Date.now() + 15 * 60_000 }); };
const over = (k, max) => { const f = failed.get(k); return !!f && f.until > Date.now() && f.n >= max; };
const lockedOut = (email, ip) => over(`${email}|${ip}`, 8) || over(email, 40);
const noteFail = (email, ip) => { bump(`${email}|${ip}`); bump(email); };
setInterval(() => { const now = Date.now(); for (const [k, v] of failed) if (v.until < now) failed.delete(k); }, 60_000).unref();

// ---------- anti-scraping ----------
// Nothing a browser can display can be made impossible to copy; the goal is to make bulk copying slow, noisy and attributable:
//   * automation clients (curl, python, headless browsers, AI/SEO crawlers) are refused; real browsers send "Mozilla/5.0" plus Fetch Metadata
//   * data APIs only answer requests that came from our own pages (Sec-Fetch-Site: same-origin, or a same-host Referer)
//   * every IP has a request budget; repeat offenders are blocked for 15 minutes
//   * every account has a request budget and a limit on how many different networks it may be used from (shared / resold logins)
const BOT_UA = /(curl|wget|python|scrapy|httpx|aiohttp|urllib|libwww|go-http|okhttp|java\/|apache-http|node-fetch|undici|axios|got\/|ruby|php|perl|guzzle|postman|insomnia|httpie|headless|phantomjs|selenium|puppeteer|playwright|crawl|spider|scrape|bot\b|gptbot|claudebot|ccbot|perplexity|bytespider|amazonbot|petalbot|semrush|ahrefs|mj12|dotbot|slurp|facebookexternalhit)/i;
const SEARCH_OK = /(googlebot|bingbot|duckduckbot|applebot(?!-extended))/i;   // real search engines: public pages + the files they need to render them
const PUBLIC_PATHS = new Set(["/", "/terms", "/privacy", "/refund", "/contact", "/sitemap.xml", "/favicon.svg", "/favicon.ico", "/og.png", "/apple-touch-icon.png", "/manifest.webmanifest"]);
const publicForSearch = (p) => PUBLIC_PATHS.has(p) || /^\/[\w.-]+\.(css|js|svg|png|webmanifest)$/.test(p);   // never /api/ or /dashboard
const looksAutomated = (ua, p) => {
  if (SEARCH_OK.test(ua)) return !publicForSearch(p);
  return !/^Mozilla\//.test(ua) || BOT_UA.test(ua);
};
const sameSiteFetch = (req) => {
  const s = req.headers["sec-fetch-site"];
  if (s) return s === "same-origin";
  try { return new URL(req.headers.referer || "").host === req.headers.host; } catch { return false; }
};
const strikes = new Map(), banned = new Map();
function strike(ip, n = 1) {
  const now = Date.now(), s = (strikes.get(ip) || []).filter((t) => now - t < 600_000);
  for (let i = 0; i < n; i++) s.push(now);
  strikes.set(ip, s);
  if (s.length >= 12) { banned.set(ip, now + 15 * 60_000); strikes.delete(ip); log("blocked", ip, "for 15 min (abuse)"); }
}
const isBanned = (ip) => { const t = banned.get(ip); if (!t) return false; if (t < Date.now()) { banned.delete(ip); return false; } return true; };
setInterval(() => { const now = Date.now(); for (const [k, t] of banned) if (t < now) banned.delete(k); for (const [k, v] of strikes) if (!v.length || now - v[v.length - 1] > 600_000) strikes.delete(k); }, 60_000).unref();
const userIps = new Map();                                              // uid -> Map(ip -> last seen)
const MAX_NETWORKS = Number(process.env.MAX_NETWORKS_PER_HOUR) || 4;
function tooManyNetworks(uid, ip) {
  const now = Date.now(), m = userIps.get(uid) || new Map();
  for (const [k, t] of m) if (now - t > 3600_000) m.delete(k);
  m.set(ip, now); userIps.set(uid, m);
  return m.size > MAX_NETWORKS;
}
setInterval(() => { const now = Date.now(); for (const [u, m] of userIps) { for (const [k, t] of m) if (now - t > 3600_000) m.delete(k); if (!m.size) userIps.delete(u); } }, 300_000).unref();
const SITE = (process.env.SITE_URL || "https://polipredict.autobot360.com").replace(/\/$/, "");
const ROBOTS = "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /dashboard\nDisallow: /login\nDisallow: /signup\nDisallow: /forgot\nDisallow: /reset\n\nSitemap: " + SITE + "/sitemap.xml\n\n" +
  ["GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "CCBot", "PerplexityBot", "Bytespider", "Amazonbot", "Google-Extended", "Applebot-Extended", "cohere-ai", "Diffbot", "FacebookBot", "meta-externalagent", "AhrefsBot", "SemrushBot", "MJ12bot", "DotBot", "PetalBot"]
    .map((b) => `User-agent: ${b}\nDisallow: /\n`).join("\n");

// ---------- signed session cookie (HMAC, expiry, per-user session version for revocation) ----------
const sign = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
const makeToken = (u) => { const body = `${u.id}.${Date.now() + SESSION_TTL}.${u.sv || 0}`; return `${body}.${sign(body)}`; };
function readToken(token) {
  const p = (token || "").split(".");
  if (p.length !== 4) return null;
  const body = p.slice(0, 3).join(".");
  const good = Buffer.from(sign(body)), got = Buffer.from(p[3]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got) || Number(p[1]) < Date.now()) return null;
  return { id: p[0], sv: Number(p[2]) };
}
const cookies = (req) =>
  Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, v.join("=")]));
const cookieName = (secure) => (secure ? "__Host-sid" : "sid");   // __Host- prefix: browser refuses it unless Secure + Path=/ + no Domain
function currentUser(req) {
  const t = readToken(cookies(req)[cookieName(isHttps(req))]);
  if (!t) return null;
  const u = readUsers().find((x) => x.id === t.id);
  return u && (u.sv || 0) === t.sv ? u : null;
}
const setSession = (req, res, user) =>
  res.setHeader("Set-Cookie", `${cookieName(isHttps(req))}=${makeToken(user)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}${isHttps(req) ? "; Secure" : ""}`);
const clearSession = (req, res) =>
  res.setHeader("Set-Cookie", `${cookieName(isHttps(req))}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isHttps(req) ? "; Secure" : ""}`);

// ---------- response helpers ----------
// Razorpay Checkout (hosted payment form) needs its script, iframe and API origins — nothing else is opened up.
const RZP = "https://checkout.razorpay.com https://api.razorpay.com";
const CSP = `default-src 'none'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; ` +
  `connect-src 'self' ${RZP} https://lumberjack.razorpay.com; frame-src ${RZP}; ` +
  "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
function securityHeaders(req, res, p) {
  // public pages (landing, legal) are indexable with snippets; the app, login and API stay out of search indexes
  if (p === "/dashboard" || p === "/login" || p === "/signup" || p === "/forgot" || p === "/reset" || p.startsWith("/api/")) res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet, noai, noimageai");
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(self \"https://api.razorpay.com\" \"https://checkout.razorpay.com\")");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (isHttps(req)) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}
function send(req, res, code, type, body, extra = {}) {
  const headers = { "Content-Type": type, Vary: "Accept-Encoding", ...extra };
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (buf.length > 1024 && /gzip/.test(req.headers["accept-encoding"] || "")) {
    return zlib.gzip(buf, { level: 5 }, (e, z) => {
      if (e) { res.writeHead(code, headers); return res.end(buf); }
      res.writeHead(code, { ...headers, "Content-Encoding": "gzip" }); res.end(z);
    });
  }
  res.writeHead(code, headers); res.end(buf);
}
const json = (req, res, code, obj) => send(req, res, code, "application/json", JSON.stringify(obj), { "Cache-Control": "no-store" });
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers["content-type"] || "")) return reject(Object.assign(new Error("Content-Type must be application/json"), { code: 415 }));
    let d = "";
    let over = false;
    req.on("data", (c) => { if (over) return; d += c; if (d.length > 4096) { over = true; d = ""; reject(Object.assign(new Error("Request too large"), { code: 413 })); } });   // keep draining, discard
    req.on("end", () => { try { const o = JSON.parse(d || "{}"); resolve(o && typeof o === "object" ? o : {}); } catch { reject(Object.assign(new Error("Invalid JSON"), { code: 400 })); } });
    req.on("error", reject);
  });
}
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0, over = false;
    req.on("data", (c) => { if (over) return; n += c.length; if (n > max) { over = true; chunks.length = 0; reject(Object.assign(new Error("Request too large"), { code: 413 })); } else chunks.push(c); });
    req.on("end", () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on("error", reject);
  });
}
// CSRF defence for state-changing requests: browser-sent Origin must match this host (plus SameSite cookies + JSON-only bodies).
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return false;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

// ---------- Polymarket: markets expiring within N minutes ----------
const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) && u.length < 500 ? u : null);
const memo = new Map();       // key -> {at, p}: caches the *promise*, so concurrent users share one upstream fetch
function cached(key, ttl, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const p = fn();
  memo.set(key, { at: Date.now(), p });
  p.catch(() => memo.delete(key));
  return p;
}
// The network path to Polymarket can drop connections now and then (seen: ~75% resets for a while). Retry quickly, and if it is
// still down, serve the last good answer for up to 2 minutes — its real fetch time is in `fetchedAt`, so the UI shows its true age.
async function getJson(u, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(7000) });
      if (!r.ok) throw new Error(`Polymarket API ${r.status}`);
      return await r.json();
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 250 * (i + 1))); }
  }
  throw last;
}
const lastGood = new Map();
const expiring = (minutes) => cached("exp" + minutes, 4000, async () => {
  try { const d = await fetchExpiring(minutes); lastGood.set(minutes, d); return d; }
  catch (e) {
    const g = lastGood.get(minutes);
    if (g && Date.now() - new Date(g.fetchedAt) < 120_000) {
      const now = Date.now();
      return { ...g, stale: true, markets: g.markets.filter((m) => new Date(m.endDate) > now) };
    }
    throw e;
  }
});
// One prediction pass per window per 2.5s, shared by every user — upstream + CPU cost doesn't grow with user count.
const expiringWithPredictions = (minutes) => cached("pred" + minutes, 2500, async () => {
  const d = await expiring(minutes);
  const markets = await Promise.all(d.markets.map(async ({ tokenUp, ...m }) => ({ ...m, prediction: await predictor.predict(m) })));
  return { ...d, markets };
});

async function fetchExpiring(minutes) {
  const now = new Date();
  const max = new Date(now.getTime() + minutes * 60_000);
  const iso = (d) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const markets = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({ closed: "false", limit: "500", order: "endDate", ascending: "true", end_date_min: iso(now), end_date_max: iso(max) });
    if (cursor) qs.set("after_cursor", cursor);
    const j = await getJson(`${GAMMA}/markets/keyset?${qs}`);
    markets.push(...(j.markets || []));
    cursor = j.next_cursor;
    if (!cursor || !(j.markets || []).length) break;
  }
  const out = markets
    .filter((m) => m.active !== false && !m.closed && m.endDate && new Date(m.endDate) > now)
    .map((m) => {
      let outcomes = [], prices = [];
      try { outcomes = JSON.parse(m.outcomes || "[]"); prices = JSON.parse(m.outcomePrices || "[]").map(Number); } catch {}
      // Same rule as polymarket.com: order-book midpoint, but last-trade price if the spread is wider than 10¢.
      const bid = num(m.bestBid), ask = num(m.bestAsk);
      let priceSource = "last trade";
      if (bid !== null && ask !== null && ask >= bid && ask - bid <= 0.1 && prices.length >= 2) {
        const mid = (bid + ask) / 2; prices = [mid, 1 - mid]; priceSource = "midpoint";
      }
      const ev = (m.events || [])[0];
      return {
        id: String(m.id),
        tokenUp: (() => { try { return JSON.parse(m.clobTokenIds)[0]; } catch { return null; } })(),
        question: String(m.question || "").slice(0, 300),
        slug: String(m.slug || "").slice(0, 200),
        url: `https://polymarket.com/event/${encodeURIComponent(ev?.slug || m.slug || "")}`,
        image: safeUrl(m.icon || m.image),
        endDate: m.endDate,
        outcomes: outcomes.map((o) => String(o).slice(0, 40)), prices, priceSource,
        volume: num(m.volumeNum ?? m.volume),       // null = Polymarket reports none (no trades yet); never invent a number
        liquidity: num(m.liquidityNum ?? m.liquidity),
        bestBid: num(m.bestBid), bestAsk: num(m.bestAsk),
        acceptingOrders: m.acceptingOrders !== false,
      };
    });
  await applyLivePrices(out);
  return { fetchedAt: now.toISOString(), windowMinutes: minutes, markets: out };
}

// Gamma's bid/ask can lag the live order book. Overwrite with CLOB data: midpoint, or last trade if spread > 10¢.
async function applyLivePrices(list) {
  const tokens = list.map((m) => m.tokenUp).filter(Boolean);
  if (!tokens.length) return;
  const body = JSON.stringify(tokens.map((t) => ({ token_id: t })));
  const post = async (ep) => {
    const r = await fetch(`https://clob.polymarket.com/${ep}`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(ep + " " + r.status);
    return r.json();
  };
  try {
    const [mids, spreads, lasts] = await Promise.all([post("midpoints"), post("spreads"), post("last-trades-prices")]);
    const last = Object.fromEntries((Array.isArray(lasts) ? lasts : []).map((x) => [x.token_id, num(x.price)]));
    for (const m of list) {
      const mid = num(mids[m.tokenUp]), spr = num(spreads[m.tokenUp]);
      let up = null, src = null;
      if (mid !== null && spr !== null && spr <= 0.1) { up = mid; src = "live order-book midpoint"; }
      else if (last[m.tokenUp] != null) { up = last[m.tokenUp]; src = "last trade (wide spread)"; }
      else if (mid !== null) { up = mid; src = "order-book midpoint (wide spread)"; }
      if (up !== null && m.outcomes.length >= 2) {
        m.prices = [up, 1 - up]; m.priceSource = src;
        if (spr !== null && mid !== null) { m.bestBid = +(mid - spr / 2).toFixed(4); m.bestAsk = +(mid + spr / 2).toFixed(4); }
      }
    }
  } catch { /* keep the Gamma-derived values */ }
}

// ---------- static files (served from memory, re-read when the file changes) ----------
const MIME = { ".webmanifest": "application/manifest+json", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const PAGES = { "/": "index.html", "/login": "login.html", "/signup": "signup.html", "/dashboard": "dashboard.html",
  "/forgot": "forgot.html", "/reset": "reset.html", "/terms": "terms.html", "/privacy": "privacy.html", "/refund": "refund.html", "/contact": "contact.html" };
const assets = new Map();
function asset(file) {
  try {
    const st = fs.statSync(file);
    const hit = assets.get(file);
    if (hit && hit.mtime === st.mtimeMs) return hit;
    const body = fs.readFileSync(file);
    const a = { mtime: st.mtimeMs, body, etag: `"${crypto.createHash("sha1").update(body).digest("hex").slice(0, 16)}"` };
    assets.set(file, a); return a;
  } catch { return null; }
}
function serveAsset(req, res, file, type) {
  const a = asset(file);
  if (!a) return false;
  if (req.headers["if-none-match"] === a.etag) { res.writeHead(304, { ETag: a.etag }); res.end(); return true; }
  send(req, res, 200, type, a.body, { ETag: a.etag, "Cache-Control": "no-cache" });
  return true;
}

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  res.on("finish", () => { const pth = (req.url || "").split("?")[0]; if (res.statusCode >= 400 || req.method === "POST") log(clientIp(req), req.method, pth, res.statusCode, Date.now() - t0 + "ms"); });
  try {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    const ip = clientIp(req);
    securityHeaders(req, res, p);
    if (p === "/healthz") return send(req, res, 200, "text/plain", "ok", { "Cache-Control": "no-store" });     // container healthcheck, exempt from the filters
    if (p === "/robots.txt") return send(req, res, 200, "text/plain; charset=utf-8", ROBOTS, { "Cache-Control": "public, max-age=3600" });
    if (p === "/favicon.ico") { res.writeHead(308, { Location: "/favicon.svg" }); return res.end(); }
    if (p === "/sitemap.xml") {
      const urls = ["/", "/terms", "/privacy", "/refund", "/contact"].map((u) => {
        let last = ""; try { last = fs.statSync(path.join(PUBLIC_DIR, PAGES[u])).mtime.toISOString().slice(0, 10); } catch {}
        return `  <url><loc>${SITE}${u === "/" ? "/" : u}</loc>${last ? `<lastmod>${last}</lastmod>` : ""}</url>`;
      });
      return send(req, res, 200, "application/xml; charset=utf-8", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, { "Cache-Control": "public, max-age=3600" });
    }
    if (isBanned(ip)) return send(req, res, 429, "text/plain", "Too many requests", { "Retry-After": "900" });
    if (limited("g:" + ip, 600, 60_000)) { strike(ip, 2); return send(req, res, 429, "text/plain", "Too many requests", { "Retry-After": "60" }); }
    const ua = String(req.headers["user-agent"] || "");
    if (p !== "/api/razorpay/webhook" && looksAutomated(ua, p)) { strike(ip); return send(req, res, 403, "text/plain", "Forbidden"); }
    if (p.startsWith("/api/") && req.method === "GET" && !sameSiteFetch(req)) { strike(ip); return json(req, res, 403, { error: "Forbidden" }); }

    if (p.startsWith("/api/")) {
      // Razorpay → us. Server-to-server (no browser Origin), so it is authenticated by its HMAC signature instead of CSRF checks.
      if (p === "/api/razorpay/webhook" && req.method === "POST") {
        if (limited("hook:" + ip, 300, 60_000)) return json(req, res, 429, { error: "Too many requests" });
        const raw = await readRaw(req, 64 * 1024);
        const r = billing.handleWebhook(raw, req.headers["x-razorpay-signature"], req.headers["x-razorpay-event-id"]);
        return json(req, res, 200, { ok: true, result: r });
      }
      if (req.method === "POST" && !sameOrigin(req)) return json(req, res, 403, { error: "Forbidden" });

      if (p === "/api/signup" && req.method === "POST") {
        if (limited("signup:" + ip, 6, 3600_000) || limited("auth:" + ip, 20, 60_000)) return json(req, res, 429, { error: "Too many attempts. Try again later." });
        const { name, email, password } = await readBody(req);
        const em = String(email || "").trim().toLowerCase();
        const pw = String(password || "");
        if (em.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return json(req, res, 400, { error: "Enter a valid email." });
        const pwErr = passwordError(pw, em);
        if (pwErr) return json(req, res, 400, { error: pwErr });
        const salt = crypto.randomBytes(16).toString("hex");
        const hash = (await scrypt(pw, salt)).toString("hex");
        const users = readUsers();                                  // re-read AFTER hashing so concurrent signups can't both win
        if (users.some((u) => u.email === em)) return json(req, res, 409, { error: "An account with this email already exists." });
        if (users.length >= MAX_USERS) return json(req, res, 503, { error: "Sign-ups are temporarily closed." });
        const user = { id: crypto.randomUUID(), name: String(name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || em.split("@")[0], email: em, salt, hash, sv: 0, createdAt: new Date().toISOString() };
        users.push(user); writeUsers(users);
        setSession(req, res, user);
        return json(req, res, 201, { ok: true });
      }
      if (p === "/api/login" && req.method === "POST") {
        if (limited("auth:" + ip, 20, 60_000)) return json(req, res, 429, { error: "Too many attempts. Try again in a minute." });
        const { email, password } = await readBody(req);
        const em = String(email || "").trim().toLowerCase().slice(0, 254);
        if (lockedOut(em, ip)) return json(req, res, 429, { error: "Too many failed attempts. Try again in 15 minutes." });
        const user = readUsers().find((u) => u.email === em);
        const ok = await verifyPassword(String(password || "").slice(0, 128), user);
        if (!ok) { noteFail(em, ip); return json(req, res, 401, { error: "Incorrect email or password." }); }
        failed.delete(`${em}|${ip}`);
        setSession(req, res, user);
        return json(req, res, 200, { ok: true });
      }
      if (p === "/api/logout" && req.method === "POST") {
        const u = currentUser(req);
        if (u) { const users = readUsers(); const i = users.findIndex((x) => x.id === u.id); if (i >= 0) { users[i].sv = (users[i].sv || 0) + 1; writeUsers(users); } } // revokes every session of this user
        clearSession(req, res);
        return json(req, res, 200, { ok: true });
      }
      // Password reset. The answer never reveals whether an account exists; the link is single-use, valid 30 minutes, and only its hash is stored.
      if (p === "/api/password/forgot" && req.method === "POST") {
        if (limited("forgot:" + ip, 6, 3600_000) || limited("auth:" + ip, 20, 60_000)) return json(req, res, 429, { error: "Too many attempts. Try again later." });
        const { email } = await readBody(req);
        const em = String(email || "").trim().toLowerCase().slice(0, 254);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return json(req, res, 400, { error: "Enter a valid email." });
        if (!mailer.configured) return json(req, res, 503, { error: "Password reset email is not set up yet. Contact support to reset your password." });
        const known = readUsers().find((u) => u.email === em);
        if (known && !limited("forgot-acct:" + em, 3, 3600_000)) {
          const token = crypto.randomBytes(32).toString("base64url");
          const users = readUsers(), i = users.findIndex((u) => u.id === known.id);
          if (i >= 0) { users[i].reset = { h: crypto.createHash("sha256").update(token).digest("hex"), exp: Date.now() + 30 * 60_000 }; writeUsers(users); }
          const base = (process.env.SITE_URL || req.headers.origin || "").replace(/\/$/, "");
          mailer.send({ to: em, subject: "Reset your Polipredict password", text: `Someone asked to reset the password for this Polipredict account.\n\nOpen this link within 30 minutes to choose a new password:\n${base}/reset?token=${token}\n\nIf this was not you, ignore this email. Your password stays the same.` })
            .catch((e) => log("reset email failed:", e.message));       // not awaited: response time is the same for unknown emails
          log("password reset requested for", known.id);
        }
        return json(req, res, 200, { ok: true });
      }
      if (p === "/api/password/reset" && req.method === "POST") {
        if (limited("reset:" + ip, 10, 3600_000)) return json(req, res, 429, { error: "Too many attempts. Try again later." });
        const { token, password } = await readBody(req);
        const pw = String(password || ""), h = crypto.createHash("sha256").update(String(token || "")).digest("hex");
        const users = readUsers(), i = users.findIndex((u) => u.reset && u.reset.h === h);
        if (i < 0 || users[i].reset.exp < Date.now()) return json(req, res, 400, { error: "This reset link is invalid or has expired. Request a new one." });
        const pwErr = passwordError(pw, users[i].email);
        if (pwErr) return json(req, res, 400, { error: pwErr });
        const salt = crypto.randomBytes(16).toString("hex"), hash = (await scrypt(pw, salt)).toString("hex");
        const fresh = readUsers(), j = fresh.findIndex((u) => u.reset && u.reset.h === h);     // re-read after hashing: a second use of the same link loses the race
        if (j < 0) return json(req, res, 400, { error: "This reset link is invalid or has expired. Request a new one." });
        fresh[j].salt = salt; fresh[j].hash = hash; fresh[j].sv = (fresh[j].sv || 0) + 1; delete fresh[j].reset;   // sv++ signs the account out everywhere
        writeUsers(fresh); failed.delete(fresh[j].email);
        log("password reset completed for", fresh[j].id);
        return json(req, res, 200, { ok: true });
      }
      if (p === "/api/preview" && req.method === "GET") {         // public: the 3 soonest real markets for the landing page
        if (limited("pub:" + ip, 30, 60_000)) return json(req, res, 429, { error: "Too many requests" });
        try {
          const d = await expiring(5);
          const rep = predictor.report();                          // real, measured numbers only (see ml/train.py)
          const served = Object.entries(rep.models || {}).find(([k]) => k.includes("SERVED"))?.[1];
          const stats = served ? {
            backtest: served.accuracy, backtestN: served.n,
            real: rep.real_polymarket?.overall_accuracy ?? null, realN: rep.real_polymarket?.markets ?? null,
            byMinutes: Object.fromEntries(Object.entries(rep.by_minutes_left || {}).map(([k, v]) => [k, v.accuracy])),
          } : null;
          return json(req, res, 200, { count: d.markets.length, stats, markets: d.markets.slice(0, 4).map(({ question, endDate, outcomes, prices }) => ({ question, endDate, outcomes, prices })) });
        } catch { return json(req, res, 200, { count: 0, stats: null, markets: [] }); }
      }
      if (p === "/api/plan" && req.method === "GET") {              // public: pricing (INR, plus a live USD estimate)
        if (limited("pub:" + ip, 30, 60_000)) return json(req, res, 429, { error: "Too many requests" });
        return json(req, res, 200, await billing.plan());
      }
      // everything below needs a signed-in user
      let user = currentUser(req);
      if (!user) return json(req, res, 401, { error: "Not signed in" });
      user = await billing.sync(user);                              // picks up weekly renewals straight from Razorpay
      if (limited("user:" + user.id, 90, 60_000) || limited("userday:" + user.id, 20000, 86400_000)) return json(req, res, 429, { error: "Too many requests" });
      if (tooManyNetworks(user.id, ip)) { log("account used from too many networks:", user.id); return json(req, res, 429, { error: "This account is being used from too many places at once. Try again later." }); }
      if (p === "/api/admin/billing" && req.method === "GET") return billing.isAdmin(user) ? json(req, res, 200, billing.report()) : json(req, res, 404, { error: "Not found" });
      if (p === "/api/me" && req.method === "GET") return json(req, res, 200, { name: user.name, email: user.email, billing: billing.status(user) });
      if (p === "/api/billing/checkout" && req.method === "POST") {
        if (limited("checkout:" + user.id, 8, 3600_000)) return json(req, res, 429, { error: "Too many attempts. Try again later." });
        return json(req, res, 200, await billing.createCheckout(user));
      }
      if (p === "/api/billing/paypal/checkout" && req.method === "POST") {
        if (limited("checkout:" + user.id, 8, 3600_000)) return json(req, res, 429, { error: "Too many attempts. Try again later." });
        return json(req, res, 200, await billing.createPaypalCheckout(user, req.headers.origin));   // origin already verified same-origin above
      }
      if (p === "/api/billing/paypal/confirm" && req.method === "POST") return json(req, res, 200, await billing.confirmPaypal(user));
      if (p === "/api/billing/verify" && req.method === "POST") {
        const u = billing.verifyCheckout(user, await readBody(req));
        return json(req, res, 200, { ok: true, billing: billing.status(u) });
      }
      if (p === "/api/billing/cancel" && req.method === "POST") {
        await billing.cancel(user);
        return json(req, res, 200, { ok: true, billing: billing.status(readUsers().find((x) => x.id === user.id)) });
      }
      // Free accounts see the markets, but every prediction result is withheld SERVER-SIDE (nothing to unhide in the browser).
      // The accuracy scorecard needs a plan too (its headline numbers are public on the landing page).
      if (p === "/api/scorecard" && !billing.entitled(user)) return json(req, res, 402, { error: "Subscription required", paywall: true });
      if (p === "/api/expiring" && req.method === "GET") {
        const asked = Number(url.searchParams.get("minutes"));
        const minutes = WINDOWS.includes(asked) ? asked : 5;
        try {
          const d = await expiringWithPredictions(minutes);
          if (billing.entitled(user)) return json(req, res, 200, d);
          // locked: keep only which markets have a model (and the coin, for colour) — no pick, probability, price move or chart data
          return json(req, res, 200, { ...d, locked: true, markets: d.markets.map((m) => ({ ...m, prediction: m.prediction && m.prediction.covered ? { covered: true, locked: true, asset: m.prediction.asset } : m.prediction })) });
        }
        catch (e) { log("upstream error:", e.message); return json(req, res, 502, { error: "Could not reach Polymarket. Retrying…" }); }
      }
      if (p === "/api/scorecard" && req.method === "GET") return json(req, res, 200, { backtest: predictor.report(), live: tracker.scorecard() });
      return json(req, res, 404, { error: "Not found" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") return send(req, res, 405, "text/plain", "Method not allowed", { Allow: "GET, HEAD" });
    if (p === "/index.html" || (p.length > 1 && p.endsWith("/") && PAGES[p.replace(/\/+$/, "")])) {      // one URL per page: /terms/ and /index.html redirect to the canonical address
      res.writeHead(308, { Location: (p === "/index.html" ? "/" : p.replace(/\/+$/, "")) + url.search }); return res.end();
    }
    if (PAGES[p]) {
      const user = currentUser(req);
      if (p === "/dashboard" && !user) { res.writeHead(302, { Location: "/login" }); return res.end(); }
      if ((p === "/login" || p === "/signup" || p === "/forgot") && user) { res.writeHead(302, { Location: "/dashboard" }); return res.end(); }
      if (serveAsset(req, res, path.join(PUBLIC_DIR, PAGES[p]), "text/html; charset=utf-8")) return;
    }
    // static assets: only whitelisted types (never .html directly), no dotfiles, no traversal
    const ext = path.extname(p), file = path.normalize(path.join(PUBLIC_DIR, p));
    if (MIME[ext] && file.startsWith(PUBLIC_DIR + path.sep) && !p.split("/").some((s) => s.startsWith("."))) {
      if (serveAsset(req, res, file, MIME[ext])) return;
    }
    if (limited("nf:" + ip, 20, 60_000)) strike(ip);               // path scanners (/.env, /wp-login ...)
    if (/text\/html/.test(req.headers.accept || "")) {                // browsers get a branded page; the status stays 404 and it is never indexed
      const a = asset(path.join(PUBLIC_DIR, "404.html"));
      if (a) { res.setHeader("X-Robots-Tag", "noindex"); return send(req, res, 404, "text/html; charset=utf-8", a.body, { "Cache-Control": "no-store" }); }
    }
    send(req, res, 404, "text/plain", "Not found");
  } catch (e) {
    if (e.code === 503) return json(req, res, 503, { error: e.message && e.message !== "busy" ? e.message : "Server busy, try again." });
    if (e.expose) return json(req, res, e.code, { error: e.message });          // billing errors written for users
    if (e.status) { log("razorpay error:", e.status, e.message); return json(req, res, 502, { error: "The payment provider is unavailable. Please try again." }); }
    const code = [400, 413, 415].includes(e.code) ? e.code : 400;
    if (code === 413) res.setHeader("Connection", "close");
    if (!res.headersSent) json(req, res, code, { error: code === 400 ? "Bad request" : e.message });
  }
});

server.requestTimeout = 15_000;       // slow-loris protection
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 50;
server.listen(PORT, HOST, () => {
  log(`Polipredict → http://${HOST}:${PORT}  (proxy-trusted: ${TRUST_PROXY}, data: ${DATA_DIR})`);
  tracker.start(() => expiring(5));    // background live track record (logs + grades predictions)
  const sweep = () => billing.sweep().then((r) => { if (r.expired || r.expiringSoon) log("billing sweep:", JSON.stringify(r)); }).catch((e) => log("billing sweep failed:", e.message));
  setTimeout(sweep, Number(process.env.SWEEP_FIRST_MS) || 30_000).unref();
  setInterval(sweep, Number(process.env.SWEEP_MS) || 5 * 60_000).unref();       // expiry tracking
});

const shutdown = (sig) => { log(sig, "— shutting down"); tracker.flush(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (e) => { log("FATAL", e.stack || e); process.exit(1); });   // systemd restarts us
process.on("unhandledRejection", (e) => log("unhandled rejection:", e && e.stack || e));
