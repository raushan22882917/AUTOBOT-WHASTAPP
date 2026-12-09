// Razorpay billing: ₹100 for the first day, then ₹299 every week (Razorpay Subscriptions with an upfront add-on).
// No SDK, no card data ever touches this server — Razorpay's hosted Checkout collects it.
//
// How a purchase flows:
//   1. POST /api/billing/checkout  → we create a Razorpay subscription (plan ₹299/week, starts in 24h, ₹100 add-on charged now)
//   2. Browser opens Razorpay Checkout, user pays ₹100 (UPI / card / netbanking) and authorises the weekly mandate
//   3. POST /api/billing/verify    → we verify Razorpay's HMAC signature, grant 24h of access
//   4. Razorpay webhooks (signed)  → every successful weekly charge extends access to the end of the paid week;
//                                    failed / cancelled / halted subscriptions simply stop extending it
// Access is always "paidUntil > now". Without RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET billing is OFF and the app stays free.
//   4. Webhooks are optional. Without one, sync() asks Razorpay for the subscription's status when a user's access is about
//      to end (or has ended) and extends it to the end of the week Razorpay says was paid.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const createPaypal = require("./paypal");

module.exports = function createBilling({ DATA_DIR, readUsers, writeUsers, log }) {
  const env = process.env;
  const KEY_ID = env.RAZORPAY_KEY_ID || "";
  const KEY_SECRET = env.RAZORPAY_KEY_SECRET || "";
  const WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET || "";
  const API = (env.RAZORPAY_API || "https://api.razorpay.com").replace(/\/$/, "");   // overridable only for tests
  const FIRST_PAISE = Number(env.PRICE_FIRST_PAISE) || 10000;                           // ₹100
  const WEEK_PAISE = Number(env.PRICE_WEEK_PAISE) || 29900;                             // ₹299
  const FREE = new Set((env.FREE_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  // Billing turns on with just the key id + secret. Renewals are picked up by asking Razorpay directly (sync below);
  // a webhook secret is optional and only makes renewals show up instantly.
  const pp = createPaypal({ DATA_DIR, log });
  const rzOn = !!(KEY_ID && KEY_SECRET);
  const configured = rzOn || pp.configured;                                    // either provider turns billing on
  const SYNC_THROTTLE = Number(env.BILLING_SYNC_THROTTLE_MS) || 60_000;      // at most one Razorpay lookup per user per minute
  const SYNC_WINDOW = Number(env.BILLING_SYNC_WINDOW_MS) || 2 * 3600_000;   // start checking Razorpay this long before access ends
  const FILE = path.join(DATA_DIR, "billing.json");
  const DAY = 86400_000;
  const ADMINS = new Set((env.ADMIN_EMAILS || env.FREE_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));

  // ---------- ledger: an append-only record of every money / access event (user ids only, never card data or emails) ----------
  const LEDGER = path.join(DATA_DIR, "billing-events.jsonl");
  const iso = (t) => (t ? new Date(t).toISOString() : null);
  function event(type, u, data = {}) {
    try {
      try { if (fs.statSync(LEDGER).size > 5_000_000) fs.renameSync(LEDGER, LEDGER + ".1"); } catch {}
      fs.appendFileSync(LEDGER, JSON.stringify({ ts: new Date().toISOString(), type, uid: u && u.id, provider: u && u.sub && u.sub.provider, ...data }) + "\n", { mode: 0o600 });
    } catch (e) { log("billing ledger write failed:", e.message); }
  }
  function recentEvents(n = 100) {
    try { return fs.readFileSync(LEDGER, "utf8").trim().split("\n").slice(-n).map((l) => JSON.parse(l)).reverse(); } catch { return []; }
  }

  let state = { planId: env.RAZORPAY_PLAN_ID || null, planAmount: env.RAZORPAY_PLAN_ID ? WEEK_PAISE : null, events: [] };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch {}
  if (env.RAZORPAY_PLAN_ID) state.planId = env.RAZORPAY_PLAN_ID;
  const save = () => { const t = FILE + ".tmp"; fs.writeFileSync(t, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(t, FILE); };

  // ---------- Razorpay REST ----------
  async function rzp(method, p, body) {
    const r = await fetch(API + p, {
      method,
      headers: { Authorization: "Basic " + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64"), "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12_000),
    }).catch((e) => { throw Object.assign(new Error("Razorpay unreachable: " + e.message), { status: 599 }); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error?.description || `Razorpay ${r.status}`), { status: r.status });
    return j;
  }
  async function ensurePlan() {
    if (state.planId && state.planAmount === WEEK_PAISE) return state.planId;
    const plan = await rzp("POST", "/v1/plans", { period: "weekly", interval: 1, item: { name: "Polipredict — weekly access", amount: WEEK_PAISE, currency: "INR" } });
    state.planId = plan.id; state.planAmount = WEEK_PAISE; save();
    return plan.id;
  }

  // ---------- INR → USD display rate (real, cached; shown only as an estimate — you are charged in INR) ----------
  let fx = { at: 0, rate: null };
  async function usdRate() {
    if (fx.rate && Date.now() - fx.at < 6 * 3600_000) return fx;
    try {
      const r = await fetch("https://api.frankfurter.dev/v1/latest?base=INR&symbols=USD", { signal: AbortSignal.timeout(5000) });
      const j = await r.json();
      if (r.ok && j.rates?.USD > 0) fx = { at: Date.now(), rate: j.rates.USD, date: j.date };
    } catch { fx.at = Date.now() - 5 * 3600_000; }          // retry in an hour; keep any stale rate
    return fx;
  }
  async function plan() {
    const f = await usdRate();
    const usd = (paise) => (f.rate ? +((paise / 100) * f.rate).toFixed(2) : null);
    return {
      configured, razorpay: rzOn, paypal: pp.configured, currency: "INR",
      paypalUsd: pp.configured ? { firstDay: pp.firstUsd, weekly: pp.weekUsd } : null,
      firstDayPaise: FIRST_PAISE, weeklyPaise: WEEK_PAISE,
      usd: f.rate ? { firstDay: usd(FIRST_PAISE), weekly: usd(WEEK_PAISE), rate: f.rate, asOf: f.date } : null,
      contact: env.CONTACT_EMAIL || null, business: env.BUSINESS_NAME || "Polipredict",
    };
  }

  // ---------- access ----------
  const isFree = (u) => FREE.has(u.email);
  const entitled = (u) => !configured || isFree(u) || (u.paidUntil || 0) > Date.now();
  const status = (u) => ({
    configured, active: entitled(u), free: configured && isFree(u),
    paidUntil: u.paidUntil || null, subscription: u.sub ? { status: u.sub.status, provider: u.sub.provider || "razorpay" } : null,
    // what the plan card shows: still running / running but will not renew / ended
    state: !configured ? "open" : isFree(u) ? "owner" : (u.paidUntil || 0) > Date.now() ? (u.sub && u.sub.status === "cancelled" ? "ending" : "active") : u.paidUntil ? "expired" : "free",
  });
  function patchUser(id, fn) {
    const users = readUsers(); const i = users.findIndex((x) => x.id === id);
    if (i < 0) return null;
    fn(users[i]); writeUsers(users); return users[i];
  }
  const bad = (m, code = 400) => Object.assign(new Error(m), { code, expose: true });   // expose: message is safe to show the user

  // ---------- checkout ----------
  // One subscription at a time: starting a second would leave the first one billing in the background.
  const OPEN = ["authenticated", "active", "pending", "approved", "suspended"];
  function guardNewCheckout(user) {
    if (user.sub && OPEN.includes(user.sub.status) && user.sub.status !== "cancelled") throw bad("You already have a plan. Cancel it first to switch payment method.", 409);
    if (entitled(user) && (user.paidUntil || 0) > Date.now() + 2 * DAY && !isFree(user)) throw bad("You already have an active plan.", 409);
  }
  async function createCheckout(user) {
    if (!rzOn) throw bad("Card/UPI payments are not enabled yet.", 503);
    guardNewCheckout(user);
    const planId = await ensurePlan();
    const startAt = Math.floor((Date.now() + DAY + 60_000) / 1000);          // weekly billing begins 24h from now
    const sub = await rzp("POST", "/v1/subscriptions", {
      plan_id: planId, total_count: 52, quantity: 1, customer_notify: 1, start_at: startAt,
      addons: [{ item: { name: "First-day access", amount: FIRST_PAISE, currency: "INR" } }],   // charged immediately
      notes: { uid: user.id },
    });
    patchUser(user.id, (u) => { u.sub = { provider: "razorpay", id: sub.id, status: "created", startAt }; });
    event("checkout_created", user, { provider: "razorpay", amountPaise: FIRST_PAISE });
    return { key: KEY_ID, subscriptionId: sub.id, name: user.name, email: user.email, amountPaise: FIRST_PAISE };
  }
  function verifyCheckout(user, b) {
    const pay = String(b.razorpay_payment_id || ""), sid = String(b.razorpay_subscription_id || ""), sig = String(b.razorpay_signature || "");
    if (!user.sub || user.sub.id !== sid) throw bad("Unknown subscription.");
    const want = crypto.createHmac("sha256", KEY_SECRET).update(`${pay}|${sid}`).digest("hex");
    const a = Buffer.from(want), g = Buffer.from(sig);
    if (a.length !== g.length || !crypto.timingSafeEqual(a, g)) throw bad("Payment could not be verified.");
    // First day paid: access until the weekly billing starts (plus a 30 min grace for the first webhook to land).
    const until = user.sub.startAt * 1000 + 30 * 60_000;
    const done = patchUser(user.id, (u) => { u.paidUntil = Math.max(u.paidUntil || 0, until); u.sub.status = "authenticated"; u.sub.paymentId = pay; });
    event("access_granted", done, { source: "razorpay_verify", until: iso(done.paidUntil), paymentId: pay });
    return done;
  }
  // ---------- PayPal ----------
  async function createPaypalCheckout(user, origin) {
    if (!pp.configured) throw bad("PayPal payments are not enabled yet.", 503);
    guardNewCheckout(user);
    const { id, approveUrl } = await pp.createSubscription(user, origin);
    patchUser(user.id, (u) => { u.sub = { provider: "paypal", id, status: "approval_pending" }; });
    event("checkout_created", user, { provider: "paypal" });
    return { approveUrl };
  }
  // Grant access from what PayPal itself reports. Called when the browser returns from PayPal, and by sync().
  // Writes the change, then records what it did: a new/extended paid period, or a status change.
  function track(userId, source, fn) {
    let before = 0, prev = null;
    const u = patchUser(userId, (x) => { before = x.paidUntil || 0; prev = x.sub && x.sub.status; fn(x); });
    if (u) {
      if ((u.paidUntil || 0) > before) event(before > Date.now() ? "renewed" : "access_granted", u, { source, until: iso(u.paidUntil) });
      if (u.sub && u.sub.status !== prev) event("status_changed", u, { source, from: prev, to: u.sub.status });
    }
    return u;
  }
  function applyPaypal(userId, s, source = "paypal_sync") {
    return track(userId, source, (u) => {
      u.sub.status = s.status.toLowerCase();
      if (s.status === "ACTIVE" && s.paidUntil && s.paidUntil > Date.now() && s.paidUntil < Date.now() + 10 * DAY) u.paidUntil = Math.max(u.paidUntil || 0, s.paidUntil);
    });
  }
  async function confirmPaypal(user) {
    if (!user.sub || user.sub.provider !== "paypal") throw bad("No PayPal checkout in progress.", 409);
    const s = await pp.getSubscription(user.sub.id);
    if (s.customId !== user.id) throw bad("This PayPal subscription does not belong to your account.");
    const u = applyPaypal(user.id, s, "paypal_return");
    const granted = (u.paidUntil || 0) > Date.now();
    // PayPal activates a subscription a few seconds after approval; the browser keeps asking while "pending"
    const pending = !granted && ["APPROVED", "ACTIVE", "APPROVAL_PENDING"].includes(s.status) && s.status !== "APPROVAL_PENDING";
    return { granted, pending, status: s.status.toLowerCase(), billing: status(u) };
  }

  async function cancel(user) {
    if (!configured) throw bad("Payments are not enabled yet.", 503);
    if (!user.sub || ["cancelled", "completed", "created", "approval_pending", "expired"].includes(user.sub.status)) throw bad("No active subscription to cancel.", 409);
    if (user.sub.provider === "paypal") {
      // PayPal cancels immediately, so first record how long the user has already paid for.
      try { applyPaypal(user.id, await pp.getSubscription(user.sub.id)); } catch (e) { log("billing: pre-cancel paypal read failed:", e.message); }
      await pp.cancel(user.sub.id);
      const c = patchUser(user.id, (u) => { u.sub.status = "cancelled"; });
      event("cancelled", c, { accessUntil: iso(c.paidUntil) });
      return;
    }
    // Razorpay: once billing has started, stop at the end of the paid week; before the first charge, cancel straight away.
    await rzp("POST", `/v1/subscriptions/${encodeURIComponent(user.sub.id)}/cancel`, { cancel_at_cycle_end: user.sub.status === "active" ? 1 : 0 });
    const c = patchUser(user.id, (u) => { u.sub.status = "cancelled"; });     // access still runs until paidUntil
    event("cancelled", c, { accessUntil: iso(c.paidUntil) });
  }

  // ---------- sync: ask Razorpay instead of waiting for a webhook ----------
  // Called on authenticated requests. Only talks to Razorpay when the user has a subscription AND their access is ending/ended,
  // and at most once a minute per user, so a mid-week subscriber costs zero API calls.
  const syncing = new Map();
  async function sync(user) {
    if (!configured || !user.sub || !user.sub.id || isFree(user) || user.sub.status === "created") return user;
    const exp = user.paidUntil || 0;
    if (exp > Date.now() + SYNC_WINDOW) return user;
    if (["cancelled", "completed", "expired"].includes(user.sub.status) && exp < Date.now() - 7 * DAY) return user;
    if (Date.now() - (syncing.get(user.id) || 0) < SYNC_THROTTLE) return user;
    syncing.set(user.id, Date.now());
    try {
      if (user.sub.provider === "paypal") return applyPaypal(user.id, await pp.getSubscription(user.sub.id)) || user;
      const s = await rzp("GET", `/v1/subscriptions/${encodeURIComponent(user.sub.id)}`);
      return track(user.id, "razorpay_sync", (u) => {
        u.sub.status = String(s.status || u.sub.status);
        const end = Number(s.current_end) * 1000;
        // paid_count >= 1 means at least one weekly charge succeeded; current_end is the end of that paid week (sanity-bounded)
        if (Number(s.paid_count) >= 1 && end > Date.now() && end < Date.now() + 10 * DAY) u.paidUntil = Math.max(u.paidUntil || 0, end);
      }) || user;
    } catch (e) { log("billing sync failed:", e.message); return user; }
  }

  // ---------- webhooks (optional; signed by Razorpay with RAZORPAY_WEBHOOK_SECRET) ----------
  function handleWebhook(raw, signature, eventId) {
    if (!WEBHOOK_SECRET || !rzOn) throw bad("Webhook not configured.", 503);
    const want = crypto.createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
    const a = Buffer.from(want), g = Buffer.from(String(signature || ""));
    if (a.length !== g.length || !crypto.timingSafeEqual(a, g)) throw bad("Bad signature.", 400);
    if (eventId && state.events.includes(eventId)) return "duplicate";
    let ev; try { ev = JSON.parse(raw.toString("utf8")); } catch { throw bad("Invalid JSON."); }
    const sub = ev.payload?.subscription?.entity;
    if (sub?.id) {
      const users = readUsers();
      const u = users.find((x) => x.sub?.id === sub.id) || users.find((x) => x.id === sub.notes?.uid);
      if (!u) log("billing: webhook for unknown subscription", sub.id);
      else {
        const name = String(ev.event || "").replace("subscription.", "");
        track(u.id, "razorpay_webhook", (x) => {
          x.sub = { ...(x.sub || {}), id: sub.id, status: name === "charged" ? "active" : name };
          if (name === "charged") {
            // current_end = end of the week just paid for; sanity-bound it so a odd payload can't grant years of access
            let end = Number(sub.current_end) * 1000;
            if (!(end > Date.now() && end < Date.now() + 10 * DAY)) end = Date.now() + 7 * DAY;
            x.paidUntil = Math.max(x.paidUntil || 0, end);
          }
        });
        log("billing:", ev.event, u.email.replace(/^(.).*(@.*)$/, "$1***$2"));
      }
    }
    if (eventId) { state.events.push(eventId); if (state.events.length > 500) state.events.shift(); save(); }
    return "ok";
  }

  // ---------- expiry tracking: runs every few minutes, independent of anyone being logged in ----------
  // 1) asks the provider about subscriptions near their end (so a renewal is recorded even if the user never comes back)
  // 2) records `expiring_soon` once per period (≤24h left) and `expired` once when access actually ends
  async function sweep() {
    if (!configured) return { checked: 0, expired: 0, expiringSoon: 0 };
    const now = Date.now(); let checked = 0, expired = 0, soon = 0;
    for (const u0 of readUsers()) {
      if (isFree(u0) || !(u0.paidUntil || u0.sub)) continue;
      let u = u0;
      if (u.sub && u.sub.id && !["created", "approval_pending"].includes(u.sub.status) && (u.paidUntil || 0) < now + SYNC_WINDOW && checked < 25) {
        u = (await sync(u)) || u; checked++;
      }
      const exp = u.paidUntil || 0;
      if (exp && exp <= now && u.expiredFor !== exp) {
        patchUser(u.id, (x) => { x.expiredFor = exp; });
        event("expired", u, { endedAt: iso(exp), providerStatus: u.sub && u.sub.status }); expired++;
      } else if (exp > now && exp - now <= DAY && u.warnedFor !== exp) {
        patchUser(u.id, (x) => { x.warnedFor = exp; });
        event("expiring_soon", u, { endsAt: iso(exp), renews: !!(u.sub && ["active", "authenticated"].includes(u.sub.status)) }); soon++;
      }
    }
    return { checked, expired, expiringSoon: soon };
  }
  // owner-only overview for GET /api/admin/billing
  const isAdmin = (u) => ADMINS.has(u.email);
  function report() {
    const now = Date.now(), users = readUsers();
    const c = { total: users.length, owners: 0, free: 0, active: 0, ending: 0, expired: 0 };
    const upcoming = [];
    for (const u of users) {
      const s = status(u).state;
      if (s === "owner") c.owners++; else if (s === "free") c.free++; else if (s === "active") c.active++; else if (s === "ending") c.ending++; else if (s === "expired") c.expired++;
      if (u.paidUntil && u.paidUntil > now) upcoming.push({ email: u.email, provider: (u.sub && u.sub.provider) || null, status: u.sub && u.sub.status, endsAt: iso(u.paidUntil), renews: !!(u.sub && ["active", "authenticated"].includes(u.sub.status)) });
    }
    upcoming.sort((a, b) => a.endsAt.localeCompare(b.endsAt));
    return { generatedAt: iso(now), counts: c, upcomingExpiries: upcoming.slice(0, 100), events: recentEvents(100) };
  }

  return { configured, isAdmin, sweep, report, plan, status, entitled, sync, createCheckout, verifyCheckout, createPaypalCheckout, confirmPaypal, cancel, handleWebhook };
};
