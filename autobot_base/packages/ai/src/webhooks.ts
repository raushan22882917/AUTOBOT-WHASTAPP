import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { decryptSecret, type Envelope } from "@agentbase/core";
import { schema, withTenant, type Db } from "@agentbase/db";
import { safeFetch, type SafeFetchOptions } from "@agentbase/ingest";

export const WEBHOOK_EVENTS = ["lead.submitted", "conversation.ended", "handoff.requested", "call.summary", "source.status_changed"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600]; // 1m, 5m, 30m, 2h, 6h -> max 6 attempts

/** Stripe-style scheme: `t=<unix>,v1=<hex hmac sha256 of "<t>.<body>">`. Receivers should reject old timestamps. */
export function signWebhook(secret: string, body: string, ts = Math.floor(Date.now() / 1000)): string {
  return `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
}

/** Fans an event out to every enabled webhook subscribed to it (one pending delivery each). */
export async function emitEvent(db: Db, workspaceId: string, event: string, payload: Record<string, unknown>): Promise<number> {
  return withTenant(db, { workspaceId }, async (tx) => {
    const hooks = await tx.select({ id: schema.webhooks.id }).from(schema.webhooks).where(sql`enabled AND ${event} = ANY(events)`);
    for (const h of hooks) await tx.insert(schema.webhookDeliveries).values({ workspaceId, webhookId: h.id, event, payload: { id: crypto.randomUUID(), type: event, created: new Date().toISOString(), data: payload } });
    return hooks.length;
  });
}

export interface DeliverDeps { db: Db; masterKey: Buffer; fetchOptions?: SafeFetchOptions }

export async function deliver(deps: DeliverDeps, workspaceId: string, deliveryId: string): Promise<"success" | "retry" | "failed" | "gone"> {
  const [d] = await withTenant(deps.db, { workspaceId }, (tx) => tx.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, deliveryId)));
  if (!d || d.status === "success") return "gone";
  const [h] = await withTenant(deps.db, { workspaceId }, (tx) => tx.select().from(schema.webhooks).where(eq(schema.webhooks.id, d.webhookId)));
  const attempts = d.attempts + 1;
  let status: number | null = null; let error: string | null = null;
  if (!h || !h.enabled) { error = "Webhook disabled or deleted"; }
  else {
    try {
      const secret = decryptSecret(deps.masterKey, h.secretEnvelope as Envelope, workspaceId);
      const body = JSON.stringify(d.payload);
      const r = await safeFetch(h.url, { ...deps.fetchOptions, method: "POST", body, headers: { "content-type": "application/json", "user-agent": "Agentbase-Webhooks/1.0", "x-agentbase-event": d.event, "x-agentbase-delivery": d.id, "x-agentbase-signature": signWebhook(secret, body) }, timeoutMs: 10_000, maxBytes: 100_000 });
      status = r.status; if (r.status < 200 || r.status >= 300) error = `HTTP ${r.status}`;
    } catch (e) { error = (e as Error).message.slice(0, 300); }
  }
  const ok = !error;
  const final = !ok && attempts >= BACKOFF_SECONDS.length + 1;
  await withTenant(deps.db, { workspaceId }, (tx) => tx.update(schema.webhookDeliveries).set({
    attempts, responseStatus: status, error, status: ok ? "success" : final ? "failed" : "pending",
    ...(ok ? { deliveredAt: new Date() } : final ? {} : { nextAttemptAt: new Date(Date.now() + BACKOFF_SECONDS[attempts - 1]! * 1000) }),
  }).where(eq(schema.webhookDeliveries.id, deliveryId)));
  return ok ? "success" : final ? "failed" : "retry";
}

/** Worker tick: claims due deliveries (cross-tenant, SKIP LOCKED) and attempts each. */
export async function runDueDeliveries(deps: DeliverDeps, limit = 25): Promise<number> {
  const due = (await deps.db.execute(sql`SELECT delivery_id, ws_id FROM claim_due_deliveries(${limit})`)) as unknown as { delivery_id: string; ws_id: string }[];
  await Promise.all(due.map((d) => deliver(deps, d.ws_id, d.delivery_id).catch(() => {})));
  return due.length;
}
