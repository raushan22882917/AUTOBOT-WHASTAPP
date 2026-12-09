// PayPal Subscriptions (redirect flow — no PayPal JavaScript ever runs on our pages):
//   plan = $1.99 for a 1-day paid trial, then $X per week until cancelled.
//   1. server creates a subscription  → PayPal returns an approval URL
//   2. the browser is sent to paypal.com, the user approves, PayPal redirects back to /dashboard?paypal=return
//   3. server asks PayPal for the subscription (never trusts the browser) and grants access for the paid period
// Needs only PAYPAL_CLIENT_ID + PAYPAL_CLIENT_SECRET (PAYPAL_ENV=live|sandbox). No webhook required.
const fs = require("fs");
const path = require("path");

module.exports = function createPaypal({ DATA_DIR, log }) {
  const env = process.env;
  const ID = env.PAYPAL_CLIENT_ID || "", SECRET = env.PAYPAL_CLIENT_SECRET || "";
  const LIVE = (env.PAYPAL_ENV || "live").toLowerCase() !== "sandbox";
  const API = (env.PAYPAL_API || (LIVE ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com")).replace(/\/$/, "");
  const FIRST = (Number(env.PAYPAL_PRICE_FIRST_USD) || 1.99).toFixed(2);   // first day
  const WEEK = (Number(env.PAYPAL_PRICE_WEEK_USD) || 3.25).toFixed(2);     // then every week (≈ ₹299 at today's rate)
  const configured = !!(ID && SECRET);
  const FILE = path.join(DATA_DIR, "paypal.json");
  let state = { productId: null, planId: null, planKey: null };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch {}
  if (env.PAYPAL_PLAN_ID) state.planId = env.PAYPAL_PLAN_ID;
  const save = () => { const t = FILE + ".tmp"; fs.writeFileSync(t, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(t, FILE); };

  let token = { v: null, exp: 0 };
  async function call(method, p, body, extra = {}) {
    if (!token.v || Date.now() > token.exp) {
      const r = await fetch(API + "/v1/oauth2/token", {
        method: "POST",
        headers: { Authorization: "Basic " + Buffer.from(`${ID}:${SECRET}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=client_credentials", signal: AbortSignal.timeout(12_000),
      }).catch((e) => { throw Object.assign(new Error("PayPal unreachable: " + e.message), { status: 599 }); });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.access_token) throw Object.assign(new Error(j.error_description || `PayPal auth ${r.status}`), { status: r.status });
      token = { v: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 300) - 60) * 1000 };
    }
    const r = await fetch(API + p, {
      method, signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + token.v, "Content-Type": "application/json", ...extra },
      body: body ? JSON.stringify(body) : undefined,
    }).catch((e) => { throw Object.assign(new Error("PayPal unreachable: " + e.message), { status: 599 }); });
    if (r.status === 204) return {};
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.message || j.name || `PayPal ${r.status}`), { status: r.status });
    return j;
  }

  // Product + plan are created once (and again only if the prices change), then reused.
  async function ensurePlan() {
    const key = `${FIRST}/${WEEK}`;
    if (state.planId && (env.PAYPAL_PLAN_ID || state.planKey === key)) return state.planId;
    if (!state.productId) {
      const prod = await call("POST", "/v1/catalogs/products", { name: "Polipredict", description: "AI predictions for expiring Polymarket markets", type: "SERVICE", category: "SOFTWARE" });
      state.productId = prod.id; save();
    }
    const money = (v) => ({ fixed_price: { value: v, currency_code: "USD" } });
    const plan = await call("POST", "/v1/billing/plans", {
      product_id: state.productId, name: `Polipredict — $${FIRST} first day, then $${WEEK}/week`,
      description: "First day, then weekly. Cancel any time.",
      billing_cycles: [
        { frequency: { interval_unit: "DAY", interval_count: 1 }, tenure_type: "TRIAL", sequence: 1, total_cycles: 1, pricing_scheme: money(FIRST) },
        { frequency: { interval_unit: "WEEK", interval_count: 1 }, tenure_type: "REGULAR", sequence: 2, total_cycles: 0, pricing_scheme: money(WEEK) },
      ],
      payment_preferences: { auto_bill_outstanding: true, setup_fee_failure_action: "CANCEL", payment_failure_threshold: 3 },
    }, { Prefer: "return=representation" });
    state.planId = plan.id; state.planKey = key; save();
    return plan.id;
  }

  async function createSubscription(user, origin) {
    const planId = await ensurePlan();
    const sub = await call("POST", "/v1/billing/subscriptions", {
      plan_id: planId, custom_id: user.id,
      subscriber: { name: { given_name: String(user.name || "Customer").slice(0, 60) }, email_address: user.email },
      application_context: {
        brand_name: "Polipredict", locale: "en-US", shipping_preference: "NO_SHIPPING", user_action: "SUBSCRIBE_NOW",
        payment_method: { payer_selected: "PAYPAL", payee_preferred: "IMMEDIATE_PAYMENT_REQUIRED" },
        return_url: origin + "/dashboard?paypal=return", cancel_url: origin + "/dashboard?paypal=cancel",
      },
    });
    const link = (sub.links || []).find((l) => l.rel === "approve");
    // only ever redirect the browser to PayPal itself
    if (!link || !/^https:\/\/([a-z0-9-]+\.)*paypal\.com\//i.test(link.href) && !env.PAYPAL_API) throw Object.assign(new Error("PayPal did not return an approval link"), { status: 502 });
    return { id: sub.id, approveUrl: link.href };
  }

  // Normalised view of a subscription: what the user has actually paid for, according to PayPal.
  async function getSubscription(id) {
    const s = await call("GET", `/v1/billing/subscriptions/${encodeURIComponent(id)}`);
    const bi = s.billing_info || {};
    const next = bi.next_billing_time ? Date.parse(bi.next_billing_time) : null;
    const paid = !!(bi.last_payment && bi.last_payment.amount && Number(bi.last_payment.amount.value) > 0);
    return { status: String(s.status || ""), customId: s.custom_id || null, paid, paidUntil: paid && next ? next : null, failed: Number(bi.failed_payments_count || 0) };
  }
  const cancel = (id) => call("POST", `/v1/billing/subscriptions/${encodeURIComponent(id)}/cancel`, { reason: "Cancelled by the customer" });

  return { configured, firstUsd: Number(FIRST), weekUsd: Number(WEEK), createSubscription, getSubscription, cancel };
};
