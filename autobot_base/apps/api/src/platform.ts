import { createHmac, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, CREDIT_PACKS, canPublishPublicly, PLAN_PRICES_INR, encryptSecret, randomToken, PLAN_LIMITS, type Plan } from "@agentbase/core";
import { WEBHOOK_EVENTS, deliver, monthCredits } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import { sql } from "drizzle-orm";
import type { Deps } from "./deps.js";
import { audit, authorize, requireUser, workspaceScope } from "./auth.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

const uuid = z.string().uuid();

export interface StripeConfig { secretKey: string; webhookSecret: string; prices: { standard?: string; pro?: string }; base?: string; successUrl: string; cancelUrl: string }

/** Verifies a Stripe-Signature header (`t=..,v1=..`) with 5-minute tolerance. */
export function verifyStripeSignature(raw: string, header: string, secret: string, now = Date.now()): boolean {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t); if (!t || Math.abs(now / 1000 - t) > 300 || !parts.v1) return false;
  const want = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  const a = Buffer.from(parts.v1), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function registerPlatformRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps); const W = "/v1/workspaces/:wid";

  // ---- outbound webhooks
  const Hook = z.object({ url: z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "http(s) only"), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) });
  app.post(`${W}/webhooks`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const wid = c.get("ws")!.id;
    const b = await parseBody(c, Hook);
    const secret = `whsec_${randomToken(24)}`;
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.webhooks).values({ workspaceId: wid, url: b.url, events: b.events, secretEnvelope: encryptSecret(deps.config.masterKey, secret, wid) }).returning({ id: schema.webhooks.id }));
    await audit(deps, wid, c.get("principal"), "webhook.created", row!.id, { events: b.events }, clientIp(c));
    return c.json({ webhook: { id: row!.id, url: b.url, events: b.events, secret } }, 201); // secret shown once
  });
  app.get(`${W}/webhooks`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    return c.json({ data: await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ id: schema.webhooks.id, url: schema.webhooks.url, events: schema.webhooks.events, enabled: schema.webhooks.enabled, createdAt: schema.webhooks.createdAt }).from(schema.webhooks).orderBy(desc(schema.webhooks.createdAt))) });
  });
  app.patch(`${W}/webhooks/:id`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const b = await parseBody(c, z.object({ enabled: z.boolean().optional(), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional() }));
    const [r] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.update(schema.webhooks).set(b).where(eq(schema.webhooks.id, parseWith(uuid, c.req.param("id")))).returning({ id: schema.webhooks.id }));
    if (!r) throw new AppError("not_found", "Webhook not found");
    return c.json({ webhook: r });
  });
  app.delete(`${W}/webhooks/:id`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.webhooks).where(eq(schema.webhooks.id, parseWith(uuid, c.req.param("id")))).returning({ id: schema.webhooks.id }));
    if (!r[0]) throw new AppError("not_found", "Webhook not found");
    return c.body(null, 204);
  });
  app.get(`${W}/webhooks/:id/deliveries`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ id: schema.webhookDeliveries.id, event: schema.webhookDeliveries.event, status: schema.webhookDeliveries.status, attempts: schema.webhookDeliveries.attempts, responseStatus: schema.webhookDeliveries.responseStatus, error: schema.webhookDeliveries.error, nextAttemptAt: schema.webhookDeliveries.nextAttemptAt, createdAt: schema.webhookDeliveries.createdAt })
      .from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, parseWith(uuid, c.req.param("id")))).orderBy(desc(schema.webhookDeliveries.createdAt)).limit(100));
    return c.json({ data: rows });
  });
  app.post(`${W}/webhooks/deliveries/:id/replay`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const [d] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.webhookDeliveries).set({ status: "pending", attempts: 0, error: null, nextAttemptAt: new Date() }).where(eq(schema.webhookDeliveries.id, id)).returning({ id: schema.webhookDeliveries.id }));
    if (!d) throw new AppError("not_found", "Delivery not found");
    const result = await deliver({ db: deps.db, masterKey: deps.config.masterKey, fetchOptions: deps.config.webhookFetch }, wid, id);
    return c.json({ result });
  });
  app.post(`${W}/webhooks/:id/test`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const d = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [h] = await tx.select({ id: schema.webhooks.id }).from(schema.webhooks).where(eq(schema.webhooks.id, id));
      if (!h) return null;
      const [r] = await tx.insert(schema.webhookDeliveries).values({ workspaceId: wid, webhookId: id, event: "ping", payload: { id: crypto.randomUUID(), type: "ping", created: new Date().toISOString(), data: {} } }).returning({ id: schema.webhookDeliveries.id });
      return r!;
    });
    if (!d) throw new AppError("not_found", "Webhook not found");
    return c.json({ result: await deliver({ db: deps.db, masterKey: deps.config.masterKey, fetchOptions: deps.config.webhookFetch }, wid, d.id), delivery_id: d.id });
  });

  // ---- billing (Stripe). Requires STRIPE_* configuration; never exercised against live Stripe in this repo's tests.
  const stripe = () => { if (!deps.config.stripe) throw new AppError("internal_error", "Billing is not configured on this deployment"); return deps.config.stripe; };
  async function stripeCall(path: string, form: Record<string, string>) {
    const s = stripe();
    const res = await fetch(`${s.base ?? "https://api.stripe.com"}/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${s.secretKey}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(15_000) });
    const j = (await res.json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!res.ok) throw new AppError("internal_error", `Stripe error: ${j.error?.message ?? res.status}`);
    return j;
  }

  app.get(`${W}/billing`, ws, async (c) => {
    authorize(c, "workspace:read"); const wid = c.get("ws")!.id;
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ plan: schema.workspaces.plan, status: schema.workspaces.planStatus, cap: schema.workspaces.spendCapCredits, customer: schema.workspaces.stripeCustomerId, slug: schema.workspaces.slug }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    const cr = await monthCredits(deps.db, wid);
    return c.json({ can_publish: canPublishPublicly({ plan: w!.plan, planStatus: w!.status, slug: w!.slug }, deps.config.complimentarySlugs), plan: w!.plan, status: w!.status, limits: PLAN_LIMITS[w!.plan as Plan], credits: { used: cr.used, limit: cr.limit, spend_cap: w!.cap }, billing_configured: Boolean(deps.config.stripe || deps.config.razorpay), providers: { stripe: Boolean(deps.config.stripe), razorpay: Boolean(deps.config.razorpay) }, has_customer: Boolean(w!.customer), credits_purchased: cr.grants,
      prices_inr: { standard: PLAN_PRICES_INR.standard, pro: PLAN_PRICES_INR.pro, gst_rate: 0.18, packs: CREDIT_PACKS } });
  });
  app.patch(`${W}/billing/spend-cap`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ credits: z.number().int().min(0).max(100_000_000).nullable() }));
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.workspaces).set({ spendCapCredits: b.credits }).where(eq(schema.workspaces.id, wid)));
    await audit(deps, wid, p, "billing.spend_cap_set", wid, { credits: b.credits }, clientIp(c));
    return c.json({ spend_cap: b.credits });
  });
  app.post(`${W}/billing/checkout`, ws, async (c) => {
    authorize(c, "apikeys:manage"); requireUser(c); const wid = c.get("ws")!.id; const s = stripe();
    const b = await parseBody(c, z.object({ plan: z.enum(["standard", "pro"]) }));
    const price = s.prices[b.plan]; if (!price) throw new AppError("internal_error", `No Stripe price configured for ${b.plan}`);
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ customer: schema.workspaces.stripeCustomerId, name: schema.workspaces.name }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    let customer = w!.customer;
    if (!customer) {
      const cu = await stripeCall("customers", { name: w!.name, "metadata[workspace_id]": wid });
      customer = String(cu.id);
      await deps.db.execute(sql`SELECT set_workspace_billing(${wid}::uuid, NULL, ${customer}, NULL, NULL)`);
    }
    const session = await stripeCall("checkout/sessions", { mode: "subscription", customer, client_reference_id: wid, "line_items[0][price]": price, "line_items[0][quantity]": "1", "metadata[workspace_id]": wid, "metadata[plan]": b.plan, "subscription_data[metadata][workspace_id]": wid, "subscription_data[metadata][plan]": b.plan, success_url: s.successUrl, cancel_url: s.cancelUrl });
    return c.json({ url: session.url });
  });
  app.post(`${W}/billing/portal`, ws, async (c) => {
    authorize(c, "apikeys:manage"); requireUser(c); const wid = c.get("ws")!.id; const s = stripe();
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ customer: schema.workspaces.stripeCustomerId }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    if (!w?.customer) throw new AppError("conflict", "No billing account yet. Start a subscription first.");
    const r = await stripeCall("billing_portal/sessions", { customer: w.customer, return_url: s.successUrl });
    return c.json({ url: r.url });
  });

  // Stripe -> us. Authenticated only by the signature.
  app.post("/billing/stripe-webhook", async (c) => {
    const s = stripe(); const raw = await c.req.text();
    if (!verifyStripeSignature(raw, c.req.header("stripe-signature") ?? "", s.webhookSecret)) throw new AppError("unauthenticated", "Invalid signature");
    const ev = JSON.parse(raw) as { id: string; type: string; data: { object: Record<string, any> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!(await deps.redis.set(`stripe-evt:${ev.id}`, "1", "EX", 86400 * 3, "NX"))) return c.json({ received: true, duplicate: true });
    const o = ev.data.object;
    const set = (wid: string, plan: string | null, customer: string | null, sub: string | null, status: string | null) => deps.db.execute(sql`SELECT set_workspace_billing(${wid}::uuid, ${plan}, ${customer}, ${sub}, ${status})`);
    const byCustomer = async (cust: string) => ((await deps.db.execute(sql`SELECT workspace_by_stripe_customer(${cust}) AS id`)) as unknown as { id: string | null }[])[0]?.id ?? null;
    switch (ev.type) {
      case "checkout.session.completed": {
        const wid = String(o.client_reference_id ?? o.metadata?.workspace_id ?? ""); const plan = o.metadata?.plan;
        if (/^[0-9a-f-]{36}$/i.test(wid) && (plan === "standard" || plan === "pro")) await set(wid, plan, o.customer ?? null, o.subscription ?? null, "active");
        break;
      }
      case "customer.subscription.updated": case "customer.subscription.deleted": {
        const wid = await byCustomer(String(o.customer)); if (!wid) break;
        const plan = o.metadata?.plan;
        if (ev.type === "customer.subscription.deleted" || o.status === "canceled") await set(wid, "free", null, null, "canceled");
        else await set(wid, plan === "standard" || plan === "pro" ? plan : null, null, o.id ?? null, o.status === "past_due" || o.status === "unpaid" ? "past_due" : "active");
        break;
      }
      case "invoice.payment_failed": { const wid = await byCustomer(String(o.customer)); if (wid) await set(wid, null, null, null, "past_due"); break; }
      case "invoice.paid": { const wid = await byCustomer(String(o.customer)); if (wid) await set(wid, null, null, null, "active"); break; }
    }
    return c.json({ received: true });
  });
}
