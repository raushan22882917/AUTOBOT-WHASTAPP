// Zero-dependency server: static pages + auth (signup/login) + Polymarket proxy.
// Run: node server.js   (Node 18+)
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const predictor = require("./predictor");
const tracker = require("./tracker");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SECRET_FILE = path.join(DATA_DIR, "secret.key");
// Polymarket's Gamma API is public: read-only market data needs NO API key.
const GAMMA = "https://gamma-api.polymarket.com";
const SESSION_TTL = 7 * 24 * 3600 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, "[]");
if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
const SECRET = fs.readFileSync(SECRET_FILE, "utf8").trim();

// ---------- users ----------
const readUsers = () => JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
const writeUsers = (u) => {
  const tmp = USERS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(u, null, 2));
  fs.renameSync(tmp, USERS_FILE);
};
const hashPassword = (pw, salt = crypto.randomBytes(16).toString("hex")) =>
  ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString("hex") });
const verifyPassword = (pw, user) => {
  const a = Buffer.from(hashPassword(pw, user.salt).hash, "hex");
  const b = Buffer.from(user.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// ---------- stateless signed session cookie ----------
const sign = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
const makeToken = (id) => {
  const body = `${id}.${Date.now() + SESSION_TTL}`;
  return `${body}.${sign(body)}`;
};
const readToken = (token) => {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const good = Buffer.from(sign(body)), got = Buffer.from(parts[2]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  if (Number(parts[1]) < Date.now()) return null;
  return parts[0];
};
const cookies = (req) =>
  Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, v.join("=")]));
const currentUser = (req) => {
  const id = readToken(cookies(req).sid);
  return id ? readUsers().find((u) => u.id === id) || null : null;
};
const setSession = (res, id) =>
  res.setHeader("Set-Cookie", `sid=${makeToken(id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}`);

// ---------- helpers ----------
const json = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
};
const readBody = (req) =>
  new Promise((resolve, reject) => {
    let d = "";
    req.on("data", (c) => { d += c; if (d.length > 10_000) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(d || "{}")); } catch { reject(new Error("bad json")); } });
  });

// naive per-IP throttle for auth endpoints
const hits = new Map();
const throttled = (req) => {
  const ip = req.socket.remoteAddress, now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 15;
};

// ---------- Polymarket: markets expiring within N minutes ----------
const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
let cache = { key: "", at: 0, data: null };
async function expiring(minutes) {
  const key = String(minutes);
  if (cache.key === key && Date.now() - cache.at < 4000) return cache.data;
  const now = new Date();
  const max = new Date(now.getTime() + minutes * 60_000);
  const iso = (d) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const markets = [];
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({
      closed: "false", limit: "500", order: "endDate", ascending: "true",
      end_date_min: iso(now), end_date_max: iso(max),
    });
    if (cursor) qs.set("after_cursor", cursor);
    const r = await fetch(`${GAMMA}/markets/keyset?${qs}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`Polymarket API ${r.status}`);
    const j = await r.json();
    markets.push(...(j.markets || []));
    cursor = j.next_cursor;
    if (!cursor || !(j.markets || []).length) break;
  }
  const out = markets
    .filter((m) => m.active !== false && !m.closed && m.endDate && new Date(m.endDate) > now)
    .map((m) => {
      let outcomes = [], prices = [];
      try { outcomes = JSON.parse(m.outcomes || "[]"); prices = JSON.parse(m.outcomePrices || "[]").map(Number); } catch {}
      // Same rule as polymarket.com: show the order-book midpoint, but if the spread is
      // wider than 10¢ fall back to the last-trade price (outcomePrices).
      const bid = num(m.bestBid), ask = num(m.bestAsk);
      let priceSource = "last trade";
      if (bid !== null && ask !== null && ask >= bid && ask - bid <= 0.1 && prices.length >= 2) {
        const mid = (bid + ask) / 2;
        prices = [mid, 1 - mid];
        priceSource = "midpoint";
      }
      const ev = (m.events || [])[0];
      return {
        id: m.id,
        tokenUp: (() => { try { return JSON.parse(m.clobTokenIds)[0]; } catch { return null; } })(),
        question: m.question,
        slug: m.slug,
        url: `https://polymarket.com/event/${ev?.slug || m.slug}`,
        image: m.icon || m.image || null,
        endDate: m.endDate,
        outcomes, prices, priceSource,
        // null = Polymarket reports no value (e.g. no trades yet); never invent a number
        volume: num(m.volumeNum ?? m.volume),
        liquidity: num(m.liquidityNum ?? m.liquidity),
        bestBid: m.bestBid ?? null,
        bestAsk: m.bestAsk ?? null,
        acceptingOrders: m.acceptingOrders !== false,
      };
    });
  await applyLivePrices(out);
  cache = { key, at: Date.now(), data: { fetchedAt: now.toISOString(), windowMinutes: minutes, markets: out } };
  return cache.data;
}

// Gamma's bid/ask/price fields can lag the live order book. Overwrite them with the CLOB's live data:
// midpoint of the book (like polymarket.com), or last trade price when the spread is wider than 10c.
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

// ---------- routes ----------
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const PAGES = { "/": "index.html", "/login": "login.html", "/signup": "signup.html", "/dashboard": "dashboard.html" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  try {
    if (p === "/api/signup" && req.method === "POST") {
      if (throttled(req)) return json(res, 429, { error: "Too many attempts. Try again in a minute." });
      const { name, email, password } = await readBody(req);
      const em = String(email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return json(res, 400, { error: "Enter a valid email." });
      if (String(password || "").length < 8) return json(res, 400, { error: "Password must be at least 8 characters." });
      const users = readUsers();
      if (users.some((u) => u.email === em)) return json(res, 409, { error: "An account with this email already exists." });
      const user = { id: crypto.randomUUID(), name: String(name || "").trim().slice(0, 60) || em.split("@")[0], email: em, ...hashPassword(String(password)), createdAt: new Date().toISOString() };
      users.push(user); writeUsers(users);
      setSession(res, user.id);
      return json(res, 201, { ok: true });
    }
    if (p === "/api/login" && req.method === "POST") {
      if (throttled(req)) return json(res, 429, { error: "Too many attempts. Try again in a minute." });
      const { email, password } = await readBody(req);
      const user = readUsers().find((u) => u.email === String(email || "").trim().toLowerCase());
      if (!user || !verifyPassword(String(password || ""), user)) return json(res, 401, { error: "Incorrect email or password." });
      setSession(res, user.id);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/logout" && req.method === "POST") {
      res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return json(res, 200, { ok: true });
    }
    if (p === "/api/me") {
      const u = currentUser(req);
      return u ? json(res, 200, { name: u.name, email: u.email }) : json(res, 401, { error: "Not signed in" });
    }
    if (p === "/api/preview") {
      // public: the 3 soonest-expiring real markets, for the landing page
      try {
        const d = await expiring(5);
        return json(res, 200, { markets: d.markets.slice(0, 3).map(({ question, endDate, outcomes, prices }) => ({ question, endDate, outcomes, prices })) });
      } catch { return json(res, 200, { markets: [] }); }
    }
    if (p === "/api/expiring") {
      if (!currentUser(req)) return json(res, 401, { error: "Not signed in" });
      const minutes = Math.min(Math.max(Number(url.searchParams.get("minutes")) || 5, 1), 120);
      try {
        const d = await expiring(minutes);
        const markets = await Promise.all(d.markets.map(async (m) => ({ ...m, prediction: await predictor.predict(m) })));
        return json(res, 200, { ...d, markets });
      }
      catch (e) { return json(res, 502, { error: "Could not reach Polymarket: " + e.message }); }
    }
    if (p === "/api/scorecard") {
      if (!currentUser(req)) return json(res, 401, { error: "Not signed in" });
      return json(res, 200, { backtest: predictor.report(), live: tracker.scorecard() });
    }
    if (p.startsWith("/api/")) return json(res, 404, { error: "Not found" });

    // pages
    if (PAGES[p]) {
      const user = currentUser(req);
      if (p === "/dashboard" && !user) { res.writeHead(302, { Location: "/login" }); return res.end(); }
      if ((p === "/login" || p === "/signup") && user) { res.writeHead(302, { Location: "/dashboard" }); return res.end(); }
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" });
      return fs.createReadStream(path.join(PUBLIC_DIR, PAGES[p])).pipe(res);
    }
    // static assets (no traversal)
    const file = path.normalize(path.join(PUBLIC_DIR, p));
    if (file.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() && !PAGES[p]) {
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
      return fs.createReadStream(file).pipe(res);
    }
    res.writeHead(404, { "Content-Type": "text/plain" }); res.end("Not found");
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Polymarket Expiry Radar → http://localhost:${PORT}`);
  tracker.start(() => expiring(5));   // background live track record (logs + grades predictions)
});
