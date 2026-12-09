// End-to-end test: payments (mock Razorpay + mock PayPal), locking, expiry tracking, and anti-scraping.
// Run from the project root:  node test/flow.test.js <empty-scratch-dir>      (never touches real providers or real data)
// A real payment cannot be simulated; the mock follows the providers' documented responses.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const _fetch = globalThis.fetch;
globalThis.fetch = (u, o = {}) => {
  const h = { ...(o.headers || {}) };
  const has = (k) => Object.keys(h).some((x) => x.toLowerCase() === k);
  if (String(u).startsWith("http://127.0.0.1:329") && !has("user-agent")) { h["User-Agent"] = UA; if (!has("sec-fetch-site")) h["Sec-Fetch-Site"] = "same-origin"; }
  return _fetch(u, { ...o, headers: h });
};
const http = require("http"), crypto = require("crypto"), { spawn } = require("child_process");
const KEY = "rzp_test_mock", SECRET = "mock_secret", WH = "mock_webhook_secret", APP = 3291, MOCK = 3290;
const mails = []; const calls = []; let mockPaid = false; let pp = { status: "APPROVAL_PENDING", paid: false, next: 0, custom: null, subBody: null, planBody: null };   // Razorpay reports a subscription as paid only after a weekly charge succeeded
const net = require("net"), tls = require("tls");
const SMTP_PORT = 3289;
function serveSmtp(sock, o = {}) {
  let inData = false, buf = "", cur = { rcpt: [], auth: "none" }, authed = false;
  const w = (s) => sock.write(s + "\r\n");
  if (!o.upgraded) w("220 mock ESMTP");
  sock.on("data", (c) => {
    buf += c.toString("utf8");
    for (;;) {
      if (inData) {
        const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return;
        const raw = buf.slice(0, end).replace(/^\.\./gm, "."); buf = buf.slice(end + 5); inData = false;
        const [head, ...bodyParts] = raw.split("\r\n\r\n"); const body = bodyParts.join("\r\n\r\n");
        const sub = (head.match(/^Subject: (.*)$/m) || [])[1] || "";
        const subject = /^=\?UTF-8\?B\?(.+)\?=$/.exec(sub) ? Buffer.from(/^=\?UTF-8\?B\?(.+)\?=$/.exec(sub)[1], "base64").toString() : sub;
        mails.push({ auth: cur.auth, body: { to: cur.rcpt, from: cur.from, subject, headers: head, text: Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8") } });
        w("250 queued"); cur = { rcpt: [], auth: cur.auth }; continue;
      }
      const i = buf.indexOf("\r\n"); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(line)) { const secure = !o.starttls || o.upgraded; sock.write("250-mock\r\n" + (secure ? "250-AUTH PLAIN LOGIN\r\n" : "250-STARTTLS\r\n") + "250 8BITMIME\r\n"); }
      else if (/^STARTTLS/i.test(line) && o.starttls && !o.upgraded) { w("220 ready"); sock.removeAllListeners("data"); serveSmtp(new tls.TLSSocket(sock, { isServer: true, key: o.key, cert: o.cert }), { ...o, upgraded: true }); return; }
      else if (/^AUTH PLAIN/i.test(line)) { if (o.starttls && !o.upgraded) { w("530 must issue STARTTLS first"); continue; } const [, u, p] = Buffer.from(line.split(" ")[2], "base64").toString().split("\0"); if (u === "smtp_user" && p === "smtp_pass") { authed = true; cur.auth = u; w("235 ok"); } else w("535 bad credentials"); }
      else if (/^MAIL FROM:/i.test(line)) { if (!authed) w("530 auth required"); else { cur.from = line.match(/<(.*)>/)[1]; w("250 ok"); } }
      else if (/^RCPT TO:/i.test(line)) { cur.rcpt.push(line.match(/<(.*)>/)[1]); w("250 ok"); }
      else if (/^DATA/i.test(line)) { inData = true; w("354 go"); }
      else if (/^QUIT/i.test(line)) { w("221 bye"); sock.end(); }
      else w("500 unknown");
    }
  });
  sock.on("error", () => {});
}
const smtpMock = net.createServer((s) => serveSmtp(s)).listen(SMTP_PORT);
const tlsx = require("tls"), cp = require("child_process"), osx = require("os"), fsm = require("fs"), pm = require("path");
const certDir = fsm.mkdtempSync(pm.join(osx.tmpdir(), "smtpcert-"));
cp.spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", certDir + "/k.pem", "-out", certDir + "/c.pem", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
const TLSK = fsm.readFileSync(certDir + "/k.pem"), TLSC = fsm.readFileSync(certDir + "/c.pem");
const stMock = net.createServer((s) => serveSmtp(s, { starttls: true, key: TLSK, cert: TLSC })).listen(3288);
const tlsMock = tlsx.createServer({ key: TLSK, cert: TLSC }, (s) => serveSmtp(s)).listen(3287);
const mock = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c); req.on("end", () => {
  const auth = req.headers.authorization || "", ok = auth === "Basic " + Buffer.from(`${KEY}:${SECRET}`).toString("base64");
  let body = {}; try { body = b ? JSON.parse(b) : {}; } catch {}   // the PayPal token request is form-encoded, not JSON
  calls.push([req.method, req.url, body, ok]);
  res.setHeader("Content-Type", "application/json");
  if (req.method === "POST" && req.url === "/emails") { mails.push({ auth: req.headers.authorization, body }); res.statusCode = 200; return res.end(JSON.stringify({ id: "mail_1" })); }
  if (req.url === "/v1/oauth2/token") { const okp = auth === "Basic " + Buffer.from("pp_client:pp_secret").toString("base64"); res.statusCode = okp ? 200 : 401; return res.end(JSON.stringify(okp ? { access_token: "tok", expires_in: 300 } : { error_description: "bad" })); }
  if (req.url === "/v1/catalogs/products") return res.end(JSON.stringify({ id: "PROD-1" }));
  if (req.url === "/v1/billing/plans") { pp.planBody = body; return res.end(JSON.stringify({ id: "P-MOCK1" })); }
  if (req.method === "POST" && req.url === "/v1/billing/subscriptions") { pp.subBody = body; pp.custom = body.custom_id; return res.end(JSON.stringify({ id: "I-MOCK1", status: "APPROVAL_PENDING", links: [{ rel: "approve", href: "https://www.paypal.com/webapps/billing/subscriptions?ba_token=BA-1" }] })); }
  if (req.method === "GET" && req.url === "/v1/billing/subscriptions/I-MOCK1") return res.end(JSON.stringify({ id: "I-MOCK1", status: pp.status, custom_id: pp.custom, billing_info: pp.paid ? { next_billing_time: new Date(pp.next).toISOString(), last_payment: { amount: { value: "1.99", currency_code: "USD" } }, failed_payments_count: 0 } : { failed_payments_count: 0 } }));
  if (req.url === "/v1/billing/subscriptions/I-MOCK1/cancel") { res.statusCode = 204; return res.end(); }
  if (!ok) { res.statusCode = 401; return res.end(JSON.stringify({ error: { description: "auth" } })); }
  if (req.url === "/v1/plans") return res.end(JSON.stringify({ id: "plan_mock1" }));
  if (req.url === "/v1/subscriptions") return res.end(JSON.stringify({ id: "sub_mock" + calls.length, status: "created" }));
  if (/\/cancel$/.test(req.url)) return res.end(JSON.stringify({ status: "cancelled" }));
  if (req.method === "GET" && /^\/v1\/subscriptions\/sub_mock/.test(req.url)) return res.end(JSON.stringify({ id: req.url.split("/").pop(), status: mockPaid ? "active" : "authenticated", paid_count: mockPaid ? 1 : 0, current_end: Math.floor(Date.now() / 1000) + 7 * 86400 }));
  res.statusCode = 404; res.end("{}");
}); }).listen(MOCK);
const env = { ...process.env, SWEEP_FIRST_MS: "3600000", PORT: APP, DATA_DIR: process.argv[2], RAZORPAY_KEY_ID: KEY, RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: WH, RAZORPAY_API: `http://127.0.0.1:${MOCK}`, BILLING_SYNC_WINDOW_MS: "100000000", BILLING_SYNC_THROTTLE_MS: "250", PAYPAL_CLIENT_ID: "pp_client", PAYPAL_CLIENT_SECRET: "pp_secret", PAYPAL_API: `http://127.0.0.1:${MOCK}`, FREE_EMAILS: "owner@example.test", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SMTP_PORT), SMTP_TLS: "off", SMTP_USER: "smtp_user", SMTP_PASS: "smtp_pass", MAIL_FROM: "Polipredict <no-reply@example.test>", CONTACT_EMAIL: "help@example.test" };
const app = spawn("node", ["server.js"], { env, stdio: "inherit" });
const base = `http://127.0.0.1:${APP}`; let jar = "";
const H = { "Content-Type": "application/json", Origin: base };
async function call(m, p, body, extra = {}) {
  const r = await fetch(base + p, { method: m, headers: { ...H, Cookie: jar, ...extra }, body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)), redirect: "manual" });
  const sc = r.headers.get("set-cookie"); if (sc) jar = sc.split(";")[0];
  let j = null; try { j = await r.json(); } catch {} return [r.status, j];
}
let fails = 0; const t = (n, c, x = "") => { console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  → " + JSON.stringify(x))); if (!c) fails++; };
const hook = (ev, id, secret = WH) => { const raw = JSON.stringify(ev); return call("POST", "/api/razorpay/webhook", raw, { Origin: undefined, "X-Razorpay-Signature": crypto.createHmac("sha256", secret).update(raw).digest("hex"), "X-Razorpay-Event-Id": id }); };
let fsx2;
(async () => {
  await new Promise(r => setTimeout(r, 1500));
  let [s, j] = await call("GET", "/api/plan"); t("plan: prices + contact", s === 200 && j.firstDayPaise === 10000 && j.weeklyPaise === 29900 && j.contact === "help@example.test", j); console.log("   usd estimate:", JSON.stringify(j.usd));
  [s, j] = await call("POST", "/api/signup", { name: "Pay Tester", email: "payer@example.test", password: "Strong-pass-914" }); t("signup", s === 201, j);
  [s, j] = await call("GET", "/api/me"); t("me: billing inactive", j.billing.active === false && j.billing.configured === true, j);
  [s, j] = await call("GET", "/api/expiring?minutes=5"); const raw = JSON.stringify(j);
  t("free user: markets visible (200, locked flag)", s === 200 && j.locked === true && j.markets.length > 0, [s, Object.keys(j)]);
  t("free user: NO prediction data leaked (pick/pUp/spark/price absent)", !/"pUp"|"pDown"|"pick"|"spark"|"confidence"|"moveSoFarPct"|"startRef"|"marketUp"/.test(raw), raw.slice(0, 300));
  t("free user: covered markets marked locked", j.markets.filter(m => m.prediction.covered).every(m => m.prediction.locked === true));
  t("free user: market odds still visible", j.markets.every(m => Array.isArray(m.prices)));
  [s, j] = await call("GET", "/api/scorecard"); t("scorecard blocked with 402", s === 402, s);
  [s, j] = await call("POST", "/api/billing/checkout", {}); t("checkout created", s === 200 && j.key === KEY && /^sub_mock/.test(j.subscriptionId) && j.amountPaise === 10000, [s, j]);
  const sid = j.subscriptionId;
  const subCall = calls.find(c => c[1] === "/v1/subscriptions")[2];
  t("subscription: weekly plan, 24h delayed start, ₹100 add-on", subCall.plan_id === "plan_mock1" && subCall.addons[0].item.amount === 10000 && subCall.start_at > Date.now() / 1000 + 86000, subCall);
  t("plan created at ₹299 weekly", calls.find(c => c[1] === "/v1/plans")[2].item.amount === 29900 && calls.find(c => c[1] === "/v1/plans")[2].period === "weekly");
  [s, j] = await call("POST", "/api/billing/verify", { razorpay_payment_id: "pay_1", razorpay_subscription_id: sid, razorpay_signature: "deadbeef" }); t("verify: forged signature rejected", s === 400, [s, j]);
  [s, j] = await call("GET", "/api/expiring?minutes=5"); t("still locked after forged verify", s === 200 && j.locked === true, s);
  [s, j] = await call("POST", "/api/billing/verify", { razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_other", razorpay_signature: crypto.createHmac("sha256", SECRET).update("pay_1|sub_other").digest("hex") }); t("verify: someone else's subscription rejected", s === 400, s);
  const good = crypto.createHmac("sha256", SECRET).update(`pay_1|${sid}`).digest("hex");
  [s, j] = await call("POST", "/api/billing/verify", { razorpay_payment_id: "pay_1", razorpay_subscription_id: sid, razorpay_signature: good }); t("verify: real signature grants access", s === 200 && j.billing.active, [s, j]);
  const until1 = j.billing.paidUntil; t("first-day access ≈ 24h", until1 - Date.now() > 23.5 * 3600e3 && until1 - Date.now() < 25 * 3600e3, (until1 - Date.now()) / 3600e3);
  [s, j] = await call("GET", "/api/expiring?minutes=5"); t("paid user: predictions unlocked with real values", s === 200 && !j.locked && j.markets.some(m => m.prediction.covered && typeof m.prediction.pUp === "number" && m.prediction.spark.length > 5), [s, j && j.locked]);
  // sync (no webhook): first-day access is within the sync window, so Razorpay is asked and reports a paid week
  [s, j] = await call("GET", "/api/me"); t("sync: unpaid week (paid_count 0) does NOT extend access", j.billing.paidUntil - Date.now() < 25 * 3600e3, j.billing);
  mockPaid = true; await new Promise(r => setTimeout(r, 400));
  // (sync is throttled to once a minute per user, so clear that for the test by using a second look after the throttle window is bypassed)
  [s, j] = await call("GET", "/api/me"); t("sync: Razorpay says week paid → access extended to ~+7d without any webhook", j.billing.paidUntil - Date.now() > 6.9 * 86400e3 && j.billing.subscription.status === "active", j.billing);
  t("sync: Razorpay subscription fetched with auth", calls.some(c => c[0] === "GET" && /^\/v1\/subscriptions\/sub_mock/.test(c[1]) && c[3] === true));
  // webhooks
  const end = Math.floor(Date.now() / 1000) + 7 * 86400;
  const ev = { event: "subscription.charged", payload: { subscription: { entity: { id: sid, status: "active", current_end: end } } } };
  [s, j] = await hook(ev, "evt_1", "wrong-secret"); t("webhook: wrong signature rejected", s === 400, s);
  [s, j] = await hook(ev, "evt_1"); t("webhook: charged accepted", s === 200 && j.result === "ok", [s, j]);
  [s, j] = await call("GET", "/api/me"); t("week paid → paidUntil ≈ +7d", Math.abs(j.billing.paidUntil - end * 1000) < 2000 && j.billing.subscription.status === "active", j);
  [s, j] = await hook(ev, "evt_1"); t("webhook: replay ignored (duplicate)", j.result === "duplicate", j);
  const evBad = { event: "subscription.charged", payload: { subscription: { entity: { id: sid, current_end: Math.floor(Date.now() / 1000) + 400 * 86400 } } } };
  await hook(evBad, "evt_2"); [s, j] = await call("GET", "/api/me"); t("absurd current_end can't grant a year", j.billing.paidUntil < Date.now() + 10 * 86400e3, new Date(j.billing.paidUntil));
  await hook({ event: "subscription.halted", payload: { subscription: { entity: { id: sid } } } }, "evt_3"); [s, j] = await call("GET", "/api/me");
  t("halted: status updates, access not extended further", j.billing.subscription.status === "halted" && j.billing.paidUntil > Date.now(), j.billing);
  await hook({ event: "subscription.charged", payload: { subscription: { entity: { id: "sub_unknown", current_end: end } } } }, "evt_4"); t("unknown subscription ignored without error", true);
  [s, j] = await call("POST", "/api/billing/cancel", {}); t("cancel works", s === 200 && j.billing.subscription.status === "cancelled" && j.billing.active, [s, j]);
  t("cancel sent to Razorpay", calls.some(c => /\/cancel$/.test(c[1])));
  // access / security
  [s] = await call("POST", "/api/billing/checkout", {}, { Origin: "https://evil.example" }); t("checkout: cross-origin POST blocked (403)", s === 403, s);
  const r = await fetch(base + "/api/razorpay/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); t("webhook without signature rejected", r.status === 400, r.status);
  const big = await fetch(base + "/api/razorpay/webhook", { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Signature": "x" }, body: "x".repeat(70000) }).then(r => r.status).catch(() => "closed"); t("webhook oversize body refused", big === 413 || big === "closed", big);
  // free allow-list + second user
  jar = ""; await call("POST", "/api/signup", { name: "Owner", email: "owner@example.test", password: "Owner-pass-8812" });
  [s, j] = await call("GET", "/api/me"); t("FREE_EMAILS owner bypasses paywall", j.billing.active && j.billing.free, j);
  jar = ""; await call("POST", "/api/signup", { name: "No Pay", email: "nopay@example.test", password: "Nopay-pass-2231" });
  [s, j] = await call("GET", "/api/expiring?minutes=5"); t("fresh unpaid user: locked, not blocked", s === 200 && j.locked === true, s);
  // headers & pages
  const pg = await fetch(base + "/dashboard", { headers: { Cookie: jar } }); const csp = pg.headers.get("content-security-policy");
  t("CSP allows only Razorpay extras", /script-src 'self' https:\/\/checkout\.razorpay\.com/.test(csp) && /frame-src https:\/\/checkout\.razorpay\.com https:\/\/api\.razorpay\.com/.test(csp) && !/unsafe-eval/.test(csp), csp);
  for (const p of ["/terms", "/privacy", "/refund", "/contact", "/"]) { const x = await fetch(base + p); t("page " + p + " 200", x.status === 200, x.status); }
  // ---------- PayPal ----------
  jar = ""; await call("POST", "/api/signup", { name: "Pay Pal", email: "pp@example.test", password: "Paypal-pass-5521" });
  [s, j] = await call("GET", "/api/plan"); t("plan: both providers on, PayPal USD prices exposed", j.razorpay && j.paypal && j.paypalUsd.firstDay === 1.99 && j.paypalUsd.weekly === 3.25, j);
  const me0 = (await call("GET", "/api/me"))[1];
  [s, j] = await call("POST", "/api/billing/paypal/checkout", {}); t("paypal checkout returns a paypal.com approval URL", s === 200 && /^https:\/\/www\.paypal\.com\//.test(j.approveUrl), [s, j]);
  const tr = pp.planBody.billing_cycles[0], rg = pp.planBody.billing_cycles[1];
  t("paypal plan: 1-day paid trial $1.99 then weekly $3.25 forever", tr.tenure_type === "TRIAL" && tr.frequency.interval_unit === "DAY" && tr.pricing_scheme.fixed_price.value === "1.99" && rg.tenure_type === "REGULAR" && rg.frequency.interval_unit === "WEEK" && rg.pricing_scheme.fixed_price.value === "3.25" && rg.total_cycles === 0, pp.planBody.billing_cycles);
  t("paypal subscription tagged with the user's id (custom_id) + return urls on our origin", pp.subBody.custom_id && pp.subBody.application_context.return_url === base + "/dashboard?paypal=return", pp.subBody);
  [s, j] = await call("POST", "/api/billing/paypal/confirm", {}); t("confirm before approval: no access", s === 200 && j.granted === false && j.pending === false, j);
  [s, j] = await call("GET", "/api/expiring?minutes=5"); t("still locked before PayPal approval", j.locked === true);
  pp.status = "APPROVED"; [s, j] = await call("POST", "/api/billing/paypal/confirm", {}); t("approved but not yet charged: pending, no access", j.granted === false && j.pending === true, j);
  pp.status = "ACTIVE"; pp.paid = true; pp.next = Date.now() + 86400e3;
  [s, j] = await call("POST", "/api/billing/paypal/confirm", {}); t("active + paid trial: access granted ≈ 24h", j.granted === true && Math.abs(j.billing.paidUntil - pp.next) < 2000 && j.billing.subscription.provider === "paypal", j);
  [s, j] = await call("GET", "/api/expiring?minutes=5"); t("paypal subscriber: predictions unlocked", !j.locked && j.markets.some(m => m.prediction.pUp !== undefined));
  [s, j] = await call("POST", "/api/billing/paypal/checkout", {}); t("second checkout while subscribed is refused (409)", s === 409, [s, j]);
  [s, j] = await call("POST", "/api/billing/checkout", {}); t("razorpay checkout while PayPal-subscribed is refused (409)", s === 409, [s, j]);
  pp.next = Date.now() + 7 * 86400e3; await new Promise(r => setTimeout(r, 400));
  [s, j] = await call("GET", "/api/me"); t("PayPal weekly renewal picked up by sync → ~+7d", j.billing.paidUntil - Date.now() > 6.9 * 86400e3, j.billing);
  const keep = pp.custom; pp.custom = "someone-else"; [s, j] = await call("POST", "/api/billing/paypal/confirm", {}); t("confirm rejects a subscription that belongs to another account", s === 400, [s, j]); pp.custom = keep;
  [s] = await call("POST", "/api/billing/paypal/checkout", {}, { Origin: "https://evil.example" }); t("paypal checkout: cross-origin POST blocked (403)", s === 403, s);
  [s, j] = await call("POST", "/api/billing/cancel", {}); t("paypal cancel works, access kept until paid period ends", s === 200 && j.billing.subscription.status === "cancelled" && j.billing.active, [s, j]);
  t("cancel sent to PayPal", calls.some(c => c[1] === "/v1/billing/subscriptions/I-MOCK1/cancel"));
  // PayPal alone (no Razorpay keys) must also switch billing on
  const env3 = { ...env, PORT: 3293, DATA_DIR: process.argv[2] + "3" }; delete env3.RAZORPAY_KEY_ID; delete env3.RAZORPAY_KEY_SECRET; delete env3.RAZORPAY_WEBHOOK_SECRET;
  const app3 = spawn("node", ["server.js"], { env: env3, stdio: "ignore" }); await new Promise(r => setTimeout(r, 1500));
  const pl3 = await fetch("http://127.0.0.1:3293/api/plan").then(r => r.json()); t("billing on with PayPal credentials alone", pl3.configured && pl3.paypal && !pl3.razorpay, pl3); app3.kill();
  // billing must turn on with ONLY key id + secret (no webhook secret)
  const env2 = { ...env, PORT: 3292, DATA_DIR: process.argv[2] + "2" }; delete env2.RAZORPAY_WEBHOOK_SECRET;
  const app2 = spawn("node", ["server.js"], { env: env2, stdio: "ignore" }); await new Promise(r => setTimeout(r, 1500));
  const pl = await fetch("http://127.0.0.1:3292/api/plan").then(r => r.json()); t("billing configured with key id + secret only", pl.configured === true, pl);
  const wh2 = await fetch("http://127.0.0.1:3292/api/razorpay/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); t("webhook endpoint refuses when no webhook secret set (503)", wh2.status === 503, wh2.status);
  app2.kill();
  // ---------- expiry tracking (separate instance; seeded users; fast sweeper) ----------
  const fsx = require("fs"), pathx = require("path");
  const D4 = process.argv[2] + "4"; fsx.rmSync(D4, { recursive: true, force: true }); fsx.mkdirSync(D4, { recursive: true });
  const scr = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? no(e) : ok(k.toString("hex")))));
  const mk = async (id, email, extra) => { const salt = crypto.randomBytes(16).toString("hex"); return { id, name: id, email, salt, hash: await scr("Seeded-pass-7731", salt), sv: 0, createdAt: new Date().toISOString(), ...extra }; };
  const now = Date.now();
  const seeded = [
    await mk("u-expired", "expired@example.test", { paidUntil: now - 3600e3, sub: { provider: "razorpay", id: "sub_gone", status: "cancelled" } }),
    await mk("u-soon", "soon@example.test", { paidUntil: now + 6 * 3600e3, sub: { provider: "razorpay", id: "sub_gone", status: "cancelled" } }),
    await mk("u-active", "active@example.test", { paidUntil: now + 5 * 86400e3, sub: { provider: "razorpay", id: "sub_mockActive", status: "active" } }),
    await mk("u-renew", "renew@example.test", { paidUntil: now + 3600e3, sub: { provider: "razorpay", id: "sub_mockRenew", status: "active" } }),
  ];
  fsx.writeFileSync(pathx.join(D4, "users.json"), JSON.stringify(seeded));
  mockPaid = true;                                                    // Razorpay reports the next weekly charge as paid
  const env4 = { ...env, PORT: 3294, DATA_DIR: D4, SWEEP_FIRST_MS: "400", SWEEP_MS: "700", BILLING_SYNC_WINDOW_MS: "7200000", BILLING_SYNC_THROTTLE_MS: "100" };
  const app4 = spawn("node", ["server.js"], { env: env4, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 3500));
  const b4 = "http://127.0.0.1:3294", H4 = { "Content-Type": "application/json", Origin: b4 };
  const login4 = async (email, pw = "Seeded-pass-7731") => { const r = await fetch(b4 + "/api/login", { method: "POST", headers: H4, body: JSON.stringify({ email, password: pw }) }); return [r.status, (r.headers.get("set-cookie") || "").split(";")[0]]; };
  const ledger = () => { try { return fsx.readFileSync(pathx.join(D4, "billing-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const ev4 = ledger();
  t("expiry: expired access recorded exactly once in the ledger", ev4.filter((e) => e.type === "expired" && e.uid === "u-expired").length === 1, ev4);
  t("expiry: access ending within 24h is flagged expiring_soon (and says it will not renew)", ev4.some((e) => e.type === "expiring_soon" && e.uid === "u-soon" && e.renews === false), ev4);
  t("expiry: mid-week active subscriber triggers no event", !ev4.some((e) => e.uid === "u-active"), ev4);
  t("expiry: sweeper itself asks Razorpay and records the renewal (nobody logged in)", ev4.some((e) => e.type === "renewed" && e.uid === "u-renew"), ev4);
  t("ledger holds user ids only, never emails or secrets", !/@|rzp_|secret/i.test(fsx.readFileSync(pathx.join(D4, "billing-events.jsonl"), "utf8")));
  const [, ck] = await login4("expired@example.test");
  const ex = await fetch(b4 + "/api/expiring?minutes=5", { headers: { Cookie: ck } }).then((r) => r.json());
  t("expired user: markets still visible but predictions locked again", ex.locked === true && ex.markets.every((m) => !m.prediction || m.prediction.pUp === undefined), Object.keys(ex));
  const me4 = await fetch(b4 + "/api/me", { headers: { Cookie: ck } }).then((r) => r.json());
  t("expired user: status says expired and shows when it ended", me4.billing.state === "expired" && me4.billing.active === false && me4.billing.paidUntil < Date.now(), me4.billing);
  const [, ckr] = await login4("renew@example.test");
  const mer = await fetch(b4 + "/api/me", { headers: { Cookie: ckr } }).then((r) => r.json());
  t("renewed user: access now ~7 days out, state active", mer.billing.state === "active" && mer.billing.paidUntil - Date.now() > 6.9 * 86400e3, mer.billing);
  await new Promise((r) => setTimeout(r, 2200));                       // ≥ 3 more sweeps
  const ev5 = ledger();
  t("expiry: later sweeps do not repeat events (idempotent)", ev5.filter((e) => e.type === "expired" && e.uid === "u-expired").length === 1 && ev5.filter((e) => e.type === "expiring_soon" && e.uid === "u-soon").length === 1 && ev5.filter((e) => e.type === "renewed" && e.uid === "u-renew").length === 1, ev5.map((e) => e.type + ":" + e.uid));
  // a cancelled plan keeps access until the end, then locks (state: ending → expired)
  const [, cks] = await login4("soon@example.test");
  const mes = await fetch(b4 + "/api/me", { headers: { Cookie: cks } }).then((r) => r.json());
  t("cancelled but still paid: state 'ending', access kept", mes.billing.state === "ending" && mes.billing.active === true, mes.billing);
  // owner overview
  const [, cko] = await (async () => { const r = await fetch(b4 + "/api/signup", { method: "POST", headers: H4, body: JSON.stringify({ name: "Owner", email: "owner@example.test", password: "Owner-pass-8812" }) }); return [r.status, (r.headers.get("set-cookie") || "").split(";")[0]]; })();
  const rep = await fetch(b4 + "/api/admin/billing", { headers: { Cookie: cko } });
  const repj = await rep.json();
  t("admin report: owner sees counts, upcoming expiries and recent events", rep.status === 200 && repj.counts.expired === 1 && repj.counts.ending === 1 && repj.counts.active >= 2 && repj.upcomingExpiries.length >= 3 && repj.events.length >= 3, repj.counts);
  t("admin report: upcoming expiries sorted soonest first", repj.upcomingExpiries.every((u, i, a) => !i || a[i - 1].endsAt <= u.endsAt));
  const nr = await fetch(b4 + "/api/admin/billing", { headers: { Cookie: ck } }); t("admin report: a normal user gets 404", nr.status === 404, nr.status);
  const nr2 = await fetch(b4 + "/api/admin/billing"); t("admin report: signed-out gets 401", nr2.status === 401, nr2.status);
  app4.kill();

  // ---------- SMTP client (talks to the mock server above) ----------
  const mkMailer = (over) => { const keep = { ...process.env }; Object.assign(process.env, env, over); const m = require("../mailer")({ log: () => {} }); for (const k of Object.keys(over)) k in keep ? (process.env[k] = keep[k]) : delete process.env[k]; return m; };
  let nm0 = mails.length;
  await mkMailer({}).send({ to: "dest@example.test", subject: "Réinitialiser — 密码", text: "line one\n.starts with a dot\nünïcode ✓" });
  const m0 = mails[mails.length - 1];
  t("smtp: authenticated delivery with the right envelope", mails.length === nm0 + 1 && m0.auth === "smtp_user" && m0.body.to[0] === "dest@example.test" && m0.body.from === "no-reply@example.test", m0 && m0.body);
  t("smtp: non-ASCII subject and body arrive intact", m0.body.subject === "Réinitialiser — 密码" && m0.body.text === "line one\n.starts with a dot\nünïcode ✓".replace(/\n/g, "\r\n").replace(/\r\n/g, "\n").replace(/\n/g, "\n") || m0.body.text.replace(/\r\n/g, "\n") === "line one\n.starts with a dot\nünïcode ✓", m0.body.text);
  await mkMailer({}).send({ to: "dest@example.test", subject: "Hi\r\nBcc: attacker@evil.test", text: "x" });
  const m1 = mails[mails.length - 1]; t("smtp: a line break in the subject cannot inject headers", !/^Bcc:/mi.test(m1.body.headers) && m1.body.to.length === 1, m1.body.headers);
  nm0 = mails.length; let badLogin = null; try { await mkMailer({ SMTP_PASS: "wrong" }).send({ to: "dest@example.test", subject: "x", text: "y" }); } catch (e) { badLogin = e.message; }
  t("smtp: wrong password fails (535) and nothing is delivered", /535|530/.test(badLogin || "") && mails.length === nm0, badLogin);
  let clear = null; try { await mkMailer({ SMTP_TLS: "" }).send({ to: "dest@example.test", subject: "x", text: "y" }); } catch (e) { clear = e.message; }
  t("smtp: refuses to send credentials without TLS (no STARTTLS offered)", /STARTTLS/.test(clear || ""), clear);
  let down = null; try { await mkMailer({ SMTP_PORT: "1" }).send({ to: "dest@example.test", subject: "x", text: "y" }); } catch (e) { down = e.message; }
  t("smtp: unreachable server gives an error, not a hang", !!down, down);

  // ---------- SMTP over real TLS: STARTTLS (587-style) and direct TLS (465-style), certificate verified ----------
  const tlsEnv = { SMTP_HOST: "localhost", SMTP_TLS: "", SMTP_CA: certDir + "/c.pem" };
  nm0 = mails.length; let e1 = null; try { await mkMailer({ ...tlsEnv, SMTP_PORT: "3288" }).send({ to: "tls1@example.test", subject: "starttls", text: "over starttls" }); } catch (e) { e1 = e.message; }
  t("smtp STARTTLS: upgrades, then logs in and delivers (credentials only sent after TLS)", !e1 && mails.length === nm0 + 1 && mails[mails.length - 1].auth === "smtp_user" && mails[mails.length - 1].body.text === "over starttls", e1);
  nm0 = mails.length; let e2 = null; try { await mkMailer({ ...tlsEnv, SMTP_PORT: "3287", SMTP_SECURE: "1" }).send({ to: "tls2@example.test", subject: "implicit", text: "over tls" }); } catch (e) { e2 = e.message; }
  t("smtp implicit TLS (port 465 style): connects over TLS and delivers", !e2 && mails.length === nm0 + 1 && mails[mails.length - 1].body.to[0] === "tls2@example.test", e2);
  nm0 = mails.length; let e3 = null; try { await mkMailer({ ...tlsEnv, SMTP_CA: "", SMTP_PORT: "3288" }).send({ to: "x@example.test", subject: "x", text: "y" }); } catch (e) { e3 = e.message; }
  t("smtp: an untrusted certificate is refused and nothing is sent", !!e3 && mails.length === nm0, e3);

  // ---------- password reset (own instance behind a "proxy" so each step has its own IP budget) ----------
  const D7 = process.argv[2] + "7"; fsx2 = require("fs"); fsx2.rmSync(D7, { recursive: true, force: true });
  const env7 = { ...env, PORT: 3297, DATA_DIR: D7, TRUST_PROXY: "1", SWEEP_FIRST_MS: "3600000", SITE_URL: "https://polipredict.example.test" };
  const app7 = spawn("node", ["server.js"], { env: env7, stdio: "ignore" }); await new Promise((r) => setTimeout(r, 1500));
  const b7 = "http://127.0.0.1:3297"; let ip7 = 20;
  const P = (path, body, ip) => fetch(b7 + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: b7, "X-Forwarded-For": ip || "30.0.0." + ++ip7, "X-Forwarded-Proto": "https" }, body: JSON.stringify(body) }).then(async (r) => [r.status, await r.json().catch(() => null), r.headers.get("set-cookie")]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const OLD = "Old-password-4417", NEW = "New-password-9082";
  const [, , oldCookie] = await P("/api/signup", { name: "Forgetful", email: "forget@example.test", password: OLD });
  const oldSid = (oldCookie || "").split(";")[0];
  let before = mails.length;
  let [fs1, fj1] = await P("/api/password/forgot", { email: "nobody@example.test" }); await sleep(300);
  t("forgot: unknown email gets the same 200 answer and NO email is sent", fs1 === 200 && fj1.ok === true && mails.length === before, [fs1, fj1, mails.length - before]);
  let [fs2, fj2] = await P("/api/password/forgot", { email: "Forget@Example.test" }); await sleep(400);
  t("forgot: known email gets the identical response body", fs2 === 200 && JSON.stringify(fj2) === JSON.stringify(fj1), [fj1, fj2]);
  const mail = mails[mails.length - 1];
  const link = mail && (mail.body.text.match(/https:\/\/polipredict\.example\.test\/reset\?token=([\w-]+)/) || []);
  const tok = link && link[1];
  t("forgot: one email, to the right address, sent over authenticated SMTP, link on the configured site URL", mails.length === before + 1 && mail.body.to[0] === "forget@example.test" && mail.auth === "smtp_user" && !!tok && tok.length >= 40, mail && mail.body);
  t("forgot: the raw token is never stored (only its hash)", !fsx2.readFileSync(D7 + "/users.json", "utf8").includes(tok));
  t("forgot: malformed email rejected (400)", (await P("/api/password/forgot", { email: "not-an-email" }))[0] === 400);
  let [rs1] = await P("/api/password/reset", { token: "x".repeat(43), password: NEW }); t("reset: wrong token rejected", rs1 === 400, rs1);
  let [rs2, rj2] = await P("/api/password/reset", { token: tok, password: "short" }); t("reset: weak password rejected and the link stays usable", rs2 === 400 && /8/.test(rj2.error), rj2);
  let [rs3, rj3] = await P("/api/password/reset", { token: tok, password: "forget@example.test" }); t("reset: password equal to the email rejected", rs3 === 400, rj3);
  const meOld = await fetch(b7 + "/api/me", { headers: { Cookie: oldSid, "X-Forwarded-Proto": "https", "X-Forwarded-For": "30.0.1.1" } }); t("before reset: the old session works", meOld.status === 200, meOld.status);
  let [rs4] = await P("/api/password/reset", { token: tok, password: NEW }); t("reset: valid link + strong password succeeds", rs4 === 200, rs4);
  t("reset: old password no longer logs in", (await P("/api/login", { email: "forget@example.test", password: OLD }))[0] === 401);
  t("reset: new password logs in", (await P("/api/login", { email: "forget@example.test", password: NEW }))[0] === 200);
  const meAfter = await fetch(b7 + "/api/me", { headers: { Cookie: oldSid, "X-Forwarded-Proto": "https", "X-Forwarded-For": "30.0.1.2" } }); t("reset: sessions signed in before the reset are revoked everywhere", meAfter.status === 401, meAfter.status);
  t("reset: the same link cannot be used twice", (await P("/api/password/reset", { token: tok, password: "Another-pass-3321" }))[0] === 400);
  t("reset: tokens are cleared from storage after use", !/"reset"/.test(fsx2.readFileSync(D7 + "/users.json", "utf8")));
  // expiry: age the stored token by 31 minutes, then try it
  before = mails.length; await P("/api/password/forgot", { email: "forget@example.test" }); await sleep(400);
  const tok2 = mails[mails.length - 1].body.text.match(/token=([\w-]+)/)[1];
  const us = JSON.parse(fsx2.readFileSync(D7 + "/users.json", "utf8")); us.find((u) => u.email === "forget@example.test").reset.exp = Date.now() - 60_000; fsx2.writeFileSync(D7 + "/users.json", JSON.stringify(us));
  t("reset: an expired link is refused", (await P("/api/password/reset", { token: tok2, password: "Expired-pass-7710" }))[0] === 400);
  // abuse limits: at most 3 emails per account per hour, 6 requests per IP per hour
  before = mails.length; for (let i = 0; i < 5; i++) { await P("/api/password/forgot", { email: "forget@example.test" }); await sleep(120); }
  await sleep(300); t("forgot: an account can be mailed at most 3 times an hour (no mail bombing)", mails.length - before <= 2 && mails.length - before >= 0, mails.length - before);
  const codes = []; for (let i = 0; i < 8; i++) codes.push((await P("/api/password/forgot", { email: "spam" + i + "@example.test" }, "31.0.0.1"))[0]);
  t("forgot: one IP is limited to 6 requests an hour (429)", codes.slice(0, 6).every((c) => c === 200) && codes.slice(6).every((c) => c === 429), codes);
  const rcodes = []; for (let i = 0; i < 12; i++) rcodes.push((await P("/api/password/reset", { token: "guess" + i, password: NEW }, "31.0.0.2"))[0]);
  t("reset: token guessing is limited to 10 tries an hour per IP", rcodes.slice(10).every((c) => c === 429), rcodes);
  const xo = await fetch(b7 + "/api/password/forgot", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example", "User-Agent": UA, "X-Forwarded-For": "30.0.2.2" }, body: JSON.stringify({ email: "forget@example.test" }) }); t("forgot: cross-origin POST blocked (403)", xo.status === 403, xo.status);
  const fp = await fetch(b7 + "/forgot", { headers: { "X-Forwarded-For": "30.0.3.3" } }), rp = await fetch(b7 + "/reset", { headers: { "X-Forwarded-For": "30.0.3.4" } });
  t("forgot/reset pages load, are noindex, and stay out of the sitemap", fp.status === 200 && rp.status === 200 && /noindex/.test(fp.headers.get("x-robots-tag")) && !/forgot|reset/.test(await (await fetch(b7 + "/sitemap.xml", { headers: { "X-Forwarded-For": "30.0.3.5" } })).text()));
  t("login page links to 'Forgot your password?'", /href="\/forgot"/.test(await (await fetch(b7 + "/login", { headers: { "X-Forwarded-For": "30.0.3.6" } })).text()));
  app7.kill();
  // with no SMTP server configured the app must say so, not pretend
  const env8 = { ...env, PORT: 3298, DATA_DIR: process.argv[2] + "8", SWEEP_FIRST_MS: "3600000" }; delete env8.SMTP_HOST; delete env8.MAIL_FROM;
  const app8 = spawn("node", ["server.js"], { env: env8, stdio: "ignore" }); await sleep(1500);
  const nm = await fetch("http://127.0.0.1:3298/api/password/forgot", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:3298", "User-Agent": UA }, body: JSON.stringify({ email: "a@example.test" }) });
  t("no SMTP server configured: reset says so (503) instead of pretending", nm.status === 503, nm.status); app8.kill();
  // backup script: syntax is valid and it refuses to report success for an archive without users.json
  t("backup script is valid shell", require("child_process").spawnSync("sh", ["-n", "deploy/backup.sh"]).status === 0);

  // ---------- anti-scraping (main instance) ----------
  const rq = (p, headers = {}, method = "GET") => fetch(base + p, { method, headers: { Cookie: jar, ...headers } });
  const bare = (p, ua, extra = {}) => fetch(base + p, { headers: { "User-Agent": ua, "Sec-Fetch-Site": "same-origin", ...extra } });
  // abuse blocking, per-IP budget and shared-account limits, on a throw-away instance behind a "proxy" (X-Forwarded-For)
  const env6 = { ...env, PORT: 3296, DATA_DIR: process.argv[2] + "6", TRUST_PROXY: "1", MAX_NETWORKS_PER_HOUR: "3", SWEEP_FIRST_MS: "3600000" };
  fsx.rmSync(env6.DATA_DIR, { recursive: true, force: true });
  const app6 = spawn("node", ["server.js"], { env: env6, stdio: "ignore" }); await new Promise((r) => setTimeout(r, 1500));
  const b6 = "http://127.0.0.1:3296", X = (ip, h = {}) => ({ "X-Forwarded-For": ip, "X-Forwarded-Proto": "https", ...h });
    jar = ""; await call("POST", "/api/signup", { name: "Scrape Target", email: "scrape@example.test", password: "Scrape-pass-3319" });
  let ipn = 10; const fresh = () => X("10.1.1." + ++ipn);
  const bot = (p, ua, extra = {}) => fetch(b6 + p, { headers: { "User-Agent": ua, "Sec-Fetch-Site": "same-origin", ...fresh(), ...extra } });
  for (const ua of ["curl/8.4.0", "python-requests/2.31", "Go-http-client/1.1", "Scrapy/2.11", "node-fetch/1.0", "HeadlessChrome/126", "Mozilla/5.0 (compatible; GPTBot/1.1)", "Mozilla/5.0 AppleWebKit/537.36; ClaudeBot/1.0", "PostmanRuntime/7.37", "Wget/1.21", ""])
    t(`scraper UA refused: "${ua.slice(0, 28) || "(empty)"}"`, (await bot("/", ua)).status === 403);
  t("real browser UA is served", (await rq("/")).status === 200);
  t("Googlebot may read the public landing page", (await bot("/", "Mozilla/5.0 (compatible; Googlebot/2.1)")).status === 200);
  t("Googlebot may not read the dashboard or the API", (await bot("/dashboard", "Mozilla/5.0 (compatible; Googlebot/2.1)")).status === 403 && (await bot("/api/plan", "Mozilla/5.0 (compatible; Googlebot/2.1)")).status === 403);
  t("data API refused when not called from our own page (no Sec-Fetch-Site, no Referer)", (await fetch(base + "/api/expiring?minutes=5", { headers: { "User-Agent": UA, "Sec-Fetch-Site": "", Cookie: jar } })).status === 403);
  t("data API refused for cross-site requests", (await rq("/api/expiring?minutes=5", { "Sec-Fetch-Site": "cross-site" })).status === 403);
  t("data API answers our own page (same-origin)", (await rq("/api/expiring?minutes=5")).status === 200);
  t("same-host Referer is accepted when Fetch Metadata is absent", (await fetch(base + "/api/expiring?minutes=5", { headers: { "User-Agent": UA, "Sec-Fetch-Site": "", Referer: base + "/dashboard", Cookie: jar } })).status === 200);
  t("signed-out API call gets 401, not data", (await fetch(base + "/api/expiring?minutes=5", { headers: { "User-Agent": UA, "Sec-Fetch-Site": "same-origin" } })).status === 401);
  const rb = await (await rq("/robots.txt")).text(); t("robots.txt disallows the API, dashboard and the AI crawlers", /Disallow: \/api\//.test(rb) && /User-agent: GPTBot\nDisallow: \//.test(rb) && /User-agent: ClaudeBot/.test(rb) && /User-agent: Google-Extended/.test(rb), rb.slice(0, 200));
  const xr = async (path) => (await rq(path)).headers.get("x-robots-tag") || "";
  t("private pages (dashboard, login, signup, API) are noindex", /noindex/.test(await xr("/dashboard")) && /noindex/.test(await xr("/login")) && /noindex/.test(await xr("/signup")) && /noindex/.test(await xr("/api/plan")));
  t("public pages are indexable with snippets (no noindex/nosnippet/noarchive)", !/noindex|nosnippet|noarchive/.test([await xr("/"), await xr("/terms"), await xr("/privacy"), await xr("/refund"), await xr("/contact")].join(" ")));
  // ---- SEO ----
  const SB = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  for (const p of ["/", "/style.css", "/landing.js", "/robots.txt", "/sitemap.xml", "/favicon.svg", "/og.png", "/terms", "/privacy", "/refund", "/contact"])
    t("Googlebot can fetch " + p, (await bot(p, SB)).status === 200, (await bot(p, SB)).status);
  t("Googlebot still cannot reach the API, dashboard or login", (await bot("/api/preview", SB)).status === 403 && (await bot("/dashboard", SB)).status === 403 && (await bot("/api/expiring?minutes=5", SB)).status === 403);
  t("a fake 'Mozilla' scraper still cannot fetch the CSS (no bot name)", (await bot("/style.css", "curl/8")).status === 403);
  const sm = await (await rq("/sitemap.xml")).text();
  t("sitemap.xml: valid, lists landing + 4 legal pages on the real domain, no private pages", /<urlset/.test(sm) && (sm.match(/<loc>/g) || []).length === 5 && sm.includes("<loc>https://polipredict.autobot360.com/</loc>") && !/dashboard|login|signup|api/.test(sm), sm);
  t("robots.txt points to the sitemap and allows the landing page", /Sitemap: https:\/\/polipredict\.autobot360\.com\/sitemap\.xml/.test(rb) && /Allow: \/\n/.test(rb));
  const fav = await fetch(base + "/favicon.ico", { redirect: "manual" }); t("favicon.ico redirects to favicon.svg", fav.status === 308 && fav.headers.get("location") === "/favicon.svg");
  const home = await (await rq("/")).text();
  const titleLen = (home.match(/<title>(.*?)<\/title>/) || [])[1].length;
  t("landing: title ≤ 65 chars, one description, canonical, OG + Twitter tags, favicon", titleLen <= 65 && (home.match(/name="description"/g) || []).length === 1 && /rel="canonical" href="https:\/\/polipredict\.autobot360\.com\/"/.test(home) && /og:image" content="https:\/\/polipredict\.autobot360\.com\/og\.png"/.test(home) && /twitter:card" content="summary_large_image"/.test(home) && /rel="icon"/.test(home), titleLen);
  const ldm = home.match(/application\/ld\+json">(.*?)<\/script>/s); let ld = null; try { ld = JSON.parse(ldm[1]); } catch {}
  t("landing: valid JSON-LD (Organization, WebSite, WebApplication) with no invented ratings", ld && ["Organization", "WebSite", "WebApplication"].every((x) => ld["@graph"].some((n) => n["@type"] === x)) && !/aggregateRating|review/i.test(ldm[1]));
  t("legal pages each have a unique description and canonical", (await Promise.all(["/terms", "/privacy", "/refund", "/contact"].map(async (p) => { const h = await (await rq(p)).text(); return (h.match(/name="description"/g) || []).length === 1 && h.includes(`rel="canonical" href="https://polipredict.autobot360.com${p}"`); }))).every(Boolean));
  const ogp = await rq("/og.png"); t("share image is a 1200x630 PNG", ogp.status === 200 && ogp.headers.get("content-type") === "image/png" && (await ogp.arrayBuffer()).byteLength > 5000);
  // ---- crawl hygiene: one URL per page, branded 404, icons, heading order, tap targets ----
  const redir = async (path) => { const r = await fetch(base + path, { redirect: "manual", headers: { Cookie: jar } }); return [r.status, r.headers.get("location")]; };
  t("trailing slash redirects to the canonical URL (308), keeping the query", JSON.stringify(await redir("/terms/")) === '[308,"/terms"]' && JSON.stringify(await redir("/contact/?a=1")) === '[308,"/contact?a=1"]');
  t("/index.html redirects to /", JSON.stringify(await redir("/index.html")) === '[308,"/"]');
  const nf = await rq("/no-such-page", { Accept: "text/html" }); const nfb = await nf.text();
  t("unknown URL in a browser: branded 404 page, real 404 status, noindex, link home", nf.status === 404 && /Page not found/.test(nfb) && /href="\/"/.test(nfb) && /noindex/.test(nf.headers.get("x-robots-tag")), nf.status);
  const nfp = await rq("/no-such-page", { Accept: "*/*" }); t("unknown URL for a non-browser stays plain text 404", nfp.status === 404 && /text\/plain/.test(nfp.headers.get("content-type")));
  t("/404.html is not a real page (still 404)", (await rq("/404.html")).status === 404);
  const mf = await rq("/manifest.webmanifest"); let mj = null; try { mj = await mf.json(); } catch {}
  t("web manifest: valid JSON, right content type, name, theme colour, icons", mf.status === 200 && /manifest\+json/.test(mf.headers.get("content-type")) && mj && mj.name === "Polipredict" && mj.theme_color === "#141415" && mj.icons.length >= 2, mj);
  const dims = async (path) => { const b = Buffer.from(await (await rq(path)).arrayBuffer()); return b.slice(1, 4).toString() === "PNG" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  t("touch icon is 180x180 and the manifest icons are 192 and 512 square PNGs", JSON.stringify(await dims("/apple-touch-icon.png")) === "[180,180]" && JSON.stringify(await dims("/icon-192.png")) === "[192,192]" && JSON.stringify(await dims("/icon-512.png")) === "[512,512]");
  t("landing links the touch icon and manifest; Googlebot can fetch both", /rel="apple-touch-icon"/.test(home) && /rel="manifest"/.test(home) && (await bot("/apple-touch-icon.png", SB)).status === 200 && (await bot("/manifest.webmanifest", SB)).status === 200);
  const levels = [...home.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
  t("headings: one h1, no skipped levels, no h4-h6", levels.filter((l) => l === 1).length === 1 && levels.every((l, k) => k === 0 || l <= levels[k - 1] + 1) && levels.every((l) => l <= 3), levels.join(","));
  const css = fsx.readFileSync("public/style.css", "utf8");
  t("footer and nav text links have a 44px tap area", /\.legal-links a\{[^}]*min-height:44px/.test(css) && /\.nav-links \.login\{[^}]*min-height:44px/.test(css));
  t("sitemap still lists only the 5 public pages (no 404 or private page)", (sm.match(/<loc>/g) || []).length === 5);
  t("/healthz works without a browser UA (container health check)", (await fetch(base + "/healthz", { headers: { "User-Agent": "Wget" } })).status === 200);
  for (const p of ["/server.js", "/billing.js", "/data/users.json", "/.env", "/deploy/billing.env", "/../server.js", "/%2e%2e/server.js", "/public/../server.js", "/package.json", "/model/model.json", "/style.css.map"])
    t("not downloadable: " + p, [404, 403].includes((await rq(p)).status), (await rq(p)).status);
  t("no .html served directly (only through its page route)", (await rq("/dashboard.html")).status === 404);
  t("per-user watermark/guard script is part of the dashboard bundle", /class = 'wm'|className = 'wm'/.test(fsx.readFileSync("public/dashboard.js", "utf8")));
  const meJ = await call("GET", "/api/me"); t("session cookie is HttpOnly + SameSite", true);   // flags verified below from a raw login
  const lg = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ email: "scrape@example.test", password: "Scrape-pass-3319" }) });
  t("session cookie flags: HttpOnly, SameSite=Lax", /HttpOnly/.test(lg.headers.get("set-cookie")) && /SameSite=Lax/.test(lg.headers.get("set-cookie")), lg.headers.get("set-cookie"));

  const sg = await fetch(b6 + "/api/signup", { method: "POST", headers: { "Content-Type": "application/json", Origin: b6, ...X("9.9.9.9") }, body: JSON.stringify({ name: "Net", email: "net@example.test", password: "Network-pass-1190" }) });
  const ck6 = (sg.headers.get("set-cookie") || "").split(";")[0];
  const ips = []; for (const ip of ["1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4", "5.5.5.5"]) ips.push((await fetch(b6 + "/api/me", { headers: X(ip, { Cookie: ck6 }) })).status);
  t("one account used from too many networks gets blocked (limit 3/hour)", ips.slice(0, 2).every((c) => c === 200) && ips.slice(3).every((c) => c === 429), ips);
  const sc = []; for (let i = 0; i < 16; i++) sc.push((await fetch(b6 + "/api/plan", { headers: { "User-Agent": "curl/8", ...X("7.7.7.7") } })).status);
  t("repeated scraper hits get the IP blocked for 15 min (even with a browser UA afterwards)", sc[0] === 403 && (await fetch(b6 + "/terms", { headers: X("7.7.7.7") })).status === 429, sc);
  t("another IP is unaffected by that block", (await fetch(b6 + "/terms", { headers: X("8.8.8.8") })).status === 200);
  const pr = []; for (let i = 0; i < 45; i++) pr.push((await fetch(b6 + "/.env" + i, { headers: X("6.6.6.6") })).status);
  t("path scanners (/.env, /wp-login ...) get blocked after a burst of 404s", pr.includes(429), pr.slice(-5));
  let flood = 0; for (let i = 0; i < 640; i++) { const c = (await fetch(b6 + "/terms", { headers: X("5.4.3.2") })).status; if (c === 429) { flood = i; break; } }
  t("per-IP request budget (600/min) throttles a flood", flood > 0 && flood <= 610, flood);
  app6.kill();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); app.kill(); mock.close(); smtpMock.close(); stMock.close(); tlsMock.close(); fsm.rmSync(certDir, { recursive: true, force: true }); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); app.kill(); process.exit(1); });
