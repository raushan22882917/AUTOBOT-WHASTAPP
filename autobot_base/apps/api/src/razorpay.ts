import { createHmac, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, CREDIT_PACKS, PLAN_PRICES_INR, STATE_CODES, baseFromInclusive, financialYear, formatInr, gstinState, isValidGstin, type Plan } from "@agentbase/core";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { audit, authorize, requireUser, workspaceScope } from "./auth.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

export interface RazorpayConfig {
  keyId: string; keySecret: string; webhookSecret: string;
  /** Razorpay Plan IDs (create them in the dashboard with the GST-INCLUSIVE monthly amount). */
  plans: { standard?: string; pro?: string };
  base?: string; callbackUrl: string;
  seller: { name: string; gstin: string; stateCode: string; address: string };
}

/** `X-Razorpay-Signature` = hex HMAC-SHA256 of the raw body with the webhook secret. */
export function verifyRazorpaySignature(raw: string, signature: string, secret: string): boolean {
  const want = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex")); const got = Buffer.from(signature);
  return got.length === want.length && timingSafeEqual(got, want);
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function registerRazorpayRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps); const W = "/v1/workspaces/:wid";
  const rz = () => { if (!deps.config.razorpay) throw new AppError("internal_error", "Razorpay is not configured on this deployment"); return deps.config.razorpay; };
  async function call(path: string, body: unknown) {
    const c = rz();
    const res = await fetch(`${c.base ?? "https://api.razorpay.com"}/v1/${path}`, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${c.keyId}:${c.keySecret}`).toString("base64")}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const j = (await res.json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!res.ok) throw new AppError("internal_error", `Razorpay error: ${j.error?.description ?? res.status}`);
    return j;
  }
  const incl = (basePaise: number) => Math.round(basePaise * 1.18);

  // ---- GST billing details
  app.get(`${W}/billing/details`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const [w] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ legal_name: schema.workspaces.legalName, gstin: schema.workspaces.gstin, address: schema.workspaces.billingAddress, state_code: schema.workspaces.billingStateCode }).from(schema.workspaces).where(eq(schema.workspaces.id, c.get("ws")!.id)));
    return c.json({ ...w, states: STATE_CODES });
  });
  app.patch(`${W}/billing/details`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ legal_name: z.string().trim().min(2).max(200), gstin: z.string().trim().toUpperCase().max(15).optional().or(z.literal("")), address: z.string().trim().min(5).max(500), state_code: z.string().regex(/^\d{2}$/).optional() }));
    const gstin = b.gstin || null;
    if (gstin && !isValidGstin(gstin)) throw new AppError("validation_error", "Invalid GSTIN (check the number; the last character is a checksum)");
    const state = gstin ? gstinState(gstin) : b.state_code;
    if (!state || !STATE_CODES[state]) throw new AppError("validation_error", "Select your state (or provide a valid GSTIN)");
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.workspaces).set({ legalName: b.legal_name, gstin, billingAddress: b.address, billingStateCode: state }).where(eq(schema.workspaces.id, wid)));
    await audit(deps, wid, p, "billing.details_updated", wid, { gstin: Boolean(gstin) }, clientIp(c));
    return c.json({ ok: true, state_code: state });
  });

  const needDetails = async (wid: string) => {
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ legal: schema.workspaces.legalName, state: schema.workspaces.billingStateCode }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    if (!w?.legal || !w.state) throw new AppError("conflict", "Add your billing details (legal name, address, state or GSTIN) before paying so we can issue a GST invoice.");
  };

  // ---- subscription (recurring plan) via Razorpay Subscriptions; the customer pays on Razorpay's hosted page (UPI, cards, netbanking, wallets)
  app.post(`${W}/billing/razorpay/subscribe`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id; const cfg = rz();
    const b = await parseBody(c, z.object({ plan: z.enum(["standard", "pro"]) }));
    const planId = cfg.plans[b.plan]; if (!planId) throw new AppError("internal_error", `No Razorpay plan configured for ${b.plan}`);
    await needDetails(wid);
    const sub = await call("subscriptions", { plan_id: planId, total_count: 120, quantity: 1, customer_notify: 1, notes: { workspace_id: wid, plan: b.plan } });
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.workspaces).set({ razorpaySubscriptionId: String(sub.id), billingProvider: "razorpay" }).where(eq(schema.workspaces.id, wid)));
    await audit(deps, wid, p, "billing.razorpay_subscription_started", String(sub.id), { plan: b.plan }, clientIp(c));
    return c.json({ url: sub.short_url, subscription_id: sub.id, amount_inr_incl_gst: incl(PLAN_PRICES_INR[b.plan as Plan] ?? 0) / 100 });
  });

  // ---- credit top-up via a Razorpay Payment Link (one-time, non-expiring credits)
  app.post(`${W}/billing/razorpay/topup`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id; const cfg = rz();
    const b = await parseBody(c, z.object({ pack: z.enum(CREDIT_PACKS.map((x) => x.key) as [string, ...string[]]) }));
    const pack = CREDIT_PACKS.find((x) => x.key === b.pack)!; await needDetails(wid);
    const link = await call("payment_links", { amount: incl(pack.price), currency: "INR", accept_partial: false, description: `${pack.credits.toLocaleString("en-IN")} message credits (incl. 18% GST)`, notes: { workspace_id: wid, credits: String(pack.credits), pack: pack.key }, callback_url: cfg.callbackUrl, callback_method: "get", reminder_enable: false });
    await audit(deps, wid, p, "billing.razorpay_topup_started", String(link.id), { pack: pack.key }, clientIp(c));
    return c.json({ url: link.short_url, payment_link_id: link.id, amount_inr_incl_gst: incl(pack.price) / 100 });
  });

  async function invoiceFor(wid: string, provider: string, externalId: string, description: string, totalPaise: number) {
    const cfg = rz();
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ legal: schema.workspaces.legalName, gstin: schema.workspaces.gstin, address: schema.workspaces.billingAddress, state: schema.workspaces.billingStateCode, name: schema.workspaces.name }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    const base = baseFromInclusive(totalPaise); const tax = totalPaise - base; const intra = w?.state === cfg.seller.stateCode; const cgst = intra ? Math.floor(tax / 2) : 0;
    const seq = ((await deps.db.execute(sql`SELECT nextval('invoice_seq') AS n`)) as unknown as { n: string }[])[0]!.n;
    const number = `AB/${financialYear()}/${String(seq).padStart(6, "0")}`;
    const rows = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.invoices).values({
      workspaceId: wid, number, provider, externalId, description, basePaise: String(base), cgstPaise: String(cgst), sgstPaise: String(intra ? tax - cgst : 0), igstPaise: String(intra ? 0 : tax), totalPaise: String(totalPaise),
      buyer: { name: w?.legal ?? w?.name, gstin: w?.gstin ?? null, address: w?.address ?? null, state: w?.state ?? null }, seller: cfg.seller,
    }).onConflictDoNothing().returning({ id: schema.invoices.id }));
    return rows[0]?.id ?? null;
  }

  async function grant(wid: string, credits: number, externalId: string) {
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.creditGrants).values({ workspaceId: wid, credits, remaining: String(credits), source: "razorpay", externalId }).onConflictDoNothing());
  }

  // ---- Razorpay -> us. Authenticated only by the HMAC signature.
  app.post("/billing/razorpay-webhook", async (c) => {
    const cfg = rz(); const raw = await c.req.text();
    if (!verifyRazorpaySignature(raw, c.req.header("x-razorpay-signature") ?? "", cfg.webhookSecret)) throw new AppError("unauthenticated", "Invalid signature");
    const evId = c.req.header("x-razorpay-event-id");
    if (evId && !(await deps.redis.set(`rzp-evt:${evId}`, "1", "EX", 86400 * 3, "NX"))) return c.json({ received: true, duplicate: true });
    const ev = JSON.parse(raw) as { event: string; payload: Record<string, { entity: Record<string, any> }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const sub = ev.payload.subscription?.entity; const pay = ev.payload.payment?.entity; const link = ev.payload.payment_link?.entity;
    const setBilling = (wid: string, plan: string | null, subId: string | null, status: string | null) => deps.db.execute(sql`SELECT set_workspace_billing_rp(${wid}::uuid, ${plan}, ${subId}, ${status})`);
    const wsOf = async (subId: string) => ((await deps.db.execute(sql`SELECT workspace_by_razorpay_sub(${subId}) AS id`)) as unknown as { id: string | null }[])[0]?.id ?? null;
    const uuidRe = /^[0-9a-f-]{36}$/i;

    switch (ev.event) {
      case "subscription.activated": case "subscription.charged": {
        const wid = (sub?.notes?.workspace_id && uuidRe.test(sub.notes.workspace_id) ? sub.notes.workspace_id : null) ?? (sub?.id ? await wsOf(sub.id) : null);
        const plan = sub?.notes?.plan; if (!wid || (plan !== "standard" && plan !== "pro")) break;
        await setBilling(wid, plan, sub!.id, "active");
        if (ev.event === "subscription.charged" && pay?.id) await invoiceFor(wid, "razorpay", pay.id, `Agentbase ${plan} plan (monthly)`, Number(pay.amount));
        break;
      }
      case "subscription.halted": case "subscription.pending": { const wid = sub?.id ? await wsOf(sub.id) : null; if (wid) await setBilling(wid, null, null, "past_due"); break; }
      case "subscription.cancelled": case "subscription.completed": { const wid = sub?.id ? await wsOf(sub.id) : null; if (wid) await setBilling(wid, "free", null, "canceled"); break; }
      case "payment.failed": { const sid = pay?.subscription_id; const wid = sid ? await wsOf(sid) : null; if (wid) await setBilling(wid, null, null, "past_due"); break; }
      case "payment_link.paid": {
        const wid = String(link?.notes?.workspace_id ?? ""); const credits = Number(link?.notes?.credits);
        if (uuidRe.test(wid) && Number.isInteger(credits) && credits > 0 && link?.id && CREDIT_PACKS.some((p) => p.credits === credits)) {
          await grant(wid, credits, String(link.id));
          await invoiceFor(wid, "razorpay", String(pay?.id ?? link.id), `${credits.toLocaleString("en-IN")} message credits`, Number(link.amount_paid ?? link.amount));
        }
        break;
      }
    }
    return c.json({ received: true });
  });

  // ---- invoices
  app.get(`${W}/billing/invoices`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ id: schema.invoices.id, number: schema.invoices.number, description: schema.invoices.description, total_paise: schema.invoices.totalPaise, created_at: schema.invoices.createdAt }).from(schema.invoices).orderBy(desc(schema.invoices.createdAt)).limit(100));
    return c.json({ data: rows.map((r) => ({ ...r, total_paise: Number(r.total_paise), total: formatInr(Number(r.total_paise)) })) });
  });
  app.get(`${W}/billing/invoices/:id/html`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const [i] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.invoices).where(eq(schema.invoices.id, parseWith(z.string().uuid(), c.req.param("id")))));
    if (!i) throw new AppError("not_found", "Invoice not found");
    const f = (v: string) => formatInr(Number(v)); const b = i.buyer as Record<string, string | null>; const s = i.seller as Record<string, string>;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tax invoice ${esc(i.number)}</title><style>body{font:14px system-ui;max-width:760px;margin:32px auto;padding:0 16px;color:#111}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}td.r,th.r{text-align:right}h1{font-size:20px}.m{color:#555}</style></head><body>
<h1>Tax invoice</h1><p class="m">No. <b>${esc(i.number)}</b> · Date ${esc(new Date(i.createdAt).toLocaleDateString("en-IN"))} · Ref ${esc(i.externalId)}</p>
<table><tr><th>Supplier</th><th>Recipient</th></tr><tr><td>${esc(s.name)}<br>${esc(s.address)}<br>GSTIN: ${esc(s.gstin)}<br>State: ${esc(STATE_CODES[s.stateCode ?? ""] ?? s.stateCode)}</td><td>${esc(b.name)}<br>${esc(b.address)}<br>GSTIN: ${esc(b.gstin ?? "Unregistered")}<br>State: ${esc(STATE_CODES[b.state ?? ""] ?? b.state)}</td></tr></table>
<table><tr><th>Description</th><th class="r">Taxable value</th></tr><tr><td>${esc(i.description)}<br><span class="m">SAC 998314 (information technology services)</span></td><td class="r">${f(i.basePaise)}</td></tr>
${Number(i.cgstPaise) ? `<tr><td>CGST 9%</td><td class="r">${f(i.cgstPaise)}</td></tr><tr><td>SGST 9%</td><td class="r">${f(i.sgstPaise)}</td></tr>` : `<tr><td>IGST 18%</td><td class="r">${f(i.igstPaise)}</td></tr>`}
<tr><th>Total (INR)</th><th class="r">${f(i.totalPaise)}</th></tr></table><p class="m">This is a computer-generated invoice. Verify seller details and SAC code with your accountant before relying on it for filings.</p></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff" } });
  });
}
