import { Ajv, type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { and, eq } from "drizzle-orm";
import { decryptSecret, type Envelope } from "@agentbase/core";
import { schema, withTenant, type Db } from "@agentbase/db";
import { safeFetch, type SafeFetchOptions } from "@agentbase/ingest";
import { escalateConversation } from "./handoff.js";
import { loadAgentConfig, type ToolContext, type ToolOutcome, type ToolRuntime } from "./runtime.js";
import type { ToolCall, ToolDef } from "./types.js";

export interface HttpActionConfig {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  auth?: { type: "bearer" | "api_key"; secret: string; header?: string };
  responseMap?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
}

export interface ActionDeps {
  db: Db;
  masterKey: Buffer;
  /** Returns false when the limit is exceeded. */
  rateLimit(key: string, limit: number, windowSec: number): Promise<boolean>;
  fetchOptions?: SafeFetchOptions;
  /** Escalation hook (Phase 6 supplies ticket creation); default just flips the conversation to handoff. */
  escalate?(ctx: ToolContext, reason: string): Promise<void>;
  emit?(event: string, workspaceId: string, payload: Record<string, unknown>): Promise<void>;
}

const ajv = new Ajv({ strict: true, allErrors: false, coerceTypes: false, removeAdditional: false });
addFormats(ajv);
const compiled = new Map<string, ValidateFunction>();
export function compileSchema(s: unknown): ValidateFunction { return ajv.compile(s as object); }
function validator(key: string, s: unknown): ValidateFunction {
  let v = compiled.get(key); if (!v) { v = compileSchema(s); compiled.set(key, v); if (compiled.size > 500) compiled.clear(); } return v;
}

/** Validates an action's parameter schema at creation time: object-typed, bounded, strict-mode compilable. */
export function assertValidParameterSchema(s: unknown): void {
  const o = s as { type?: string; properties?: Record<string, unknown> };
  if (!o || o.type !== "object") throw new Error("parameters must be a JSON Schema with type \"object\"");
  if (Object.keys(o.properties ?? {}).length > 20) throw new Error("At most 20 parameters");
  if (JSON.stringify(s).length > 8000) throw new Error("Parameter schema too large");
  compileSchema({ additionalProperties: false, ...o });
}

const FORBIDDEN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "proxy-authorization", "cookie"]);
export function assertValidHttpConfig(h: HttpActionConfig): void {
  if (!/^https?:\/\//i.test(h.url.replace(/\{\{[^}]+\}\}/g, "x"))) throw new Error("url must start with http:// or https://");
  for (const k of Object.keys(h.headers ?? {})) if (FORBIDDEN_HEADERS.has(k.toLowerCase())) throw new Error(`Header ${k} is not allowed`);
}

// ---- templating ----
const get = (obj: unknown, path: string): unknown => path.split(/[.[\]]+/).filter(Boolean).reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
type Scope = { args: Record<string, unknown>; secret: Record<string, string> };
const PH = /\{\{\s*(args|secret)\.([\w.[\]-]+)\s*\}\}/g;

function interpolate(s: string, sc: Scope, enc: boolean, allowSecret: boolean): string {
  return s.replace(PH, (_m, ns: string, path: string) => {
    if (ns === "secret") { if (!allowSecret) throw new Error("Secrets are not allowed here"); const v = sc.secret[path]; if (v === undefined) throw new Error(`Unknown secret ${path}`); return v; }
    const v = get(sc.args, path); const str = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return enc ? encodeURIComponent(str) : str;
  });
}
function templateBody(b: unknown, sc: Scope): unknown {
  if (typeof b === "string") { const m = /^\{\{\s*args\.([\w.[\]-]+)\s*\}\}$/.exec(b); return m ? get(sc.args, m[1]!) : interpolate(b, sc, false, false); }
  if (Array.isArray(b)) return b.map((x) => templateBody(x, sc));
  if (b && typeof b === "object") return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, templateBody(v, sc)]));
  return b;
}
const secretNames = (h: HttpActionConfig): string[] => {
  const found = [...JSON.stringify(h).matchAll(/\{\{\s*secret\.([\w.-]+)\s*\}\}/g)].map((m) => m[1]!);
  return [...new Set([...found, ...(h.auth ? [h.auth.secret] : [])])];
};

const MAX_RESULT = 4000;
const redact = (s: string, secrets: string[]) => secrets.reduce((acc, sec) => (sec.length >= 6 ? acc.split(sec).join("[redacted]") : acc), s);

/** Decrypts the named workspace secrets (server-side only). */
export async function loadSecrets(db: Db, masterKey: Buffer, ws: string, names: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!names.length) return out;
  const rows = await withTenant(db, { workspaceId: ws }, (tx) => tx.select({ name: schema.secrets.name, envelope: schema.secrets.envelope }).from(schema.secrets));
  for (const r of rows) if (names.includes(r.name)) out[r.name] = decryptSecret(masterKey, r.envelope as Envelope, ws);
  return out;
}

export async function runHttpAction(deps: ActionDeps, ws: string, h: HttpActionConfig, args: Record<string, unknown>): Promise<{ ok: boolean; status?: number; data?: unknown; error?: string }> {
  const secrets: Record<string, string> = {};
  const names = secretNames(h);
  if (names.length) {
    const rows = await withTenant(deps.db, { workspaceId: ws }, (tx) => tx.select({ name: schema.secrets.name, envelope: schema.secrets.envelope }).from(schema.secrets));
    for (const r of rows) if (names.includes(r.name)) secrets[r.name] = decryptSecret(deps.masterKey, r.envelope as Envelope, ws);
    for (const n of names) if (secrets[n] === undefined) return { ok: false, error: `Secret ${n} is not configured` };
  }
  const sc: Scope = { args, secret: secrets };
  const secretValues = Object.values(secrets);
  try {
    // URL: args are percent-encoded; secrets (e.g. webhook URLs) are inserted verbatim.
    const url = h.url.replace(PH, (m, ns: string, p: string) => (ns === "secret" ? interpolate(m, sc, false, true) : interpolate(m, sc, true, false)));
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(h.headers ?? {})) headers[k] = interpolate(v, sc, false, true);
    if (h.auth?.type === "bearer") headers.authorization = `Bearer ${secrets[h.auth.secret]}`;
    if (h.auth?.type === "api_key") headers[h.auth.header ?? "x-api-key"] = secrets[h.auth.secret]!;
    let body: string | undefined;
    if (h.body !== undefined && h.method !== "GET") { body = JSON.stringify(templateBody(h.body, sc)); headers["content-type"] ??= "application/json"; }
    const attempts = h.method === "GET" ? Math.min(h.retries ?? 0, 2) + 1 : 1;
    let last: Awaited<ReturnType<typeof safeFetch>> | null = null; let err: unknown = null;
    for (let i = 0; i < attempts; i++) {
      try {
        last = await safeFetch(url, { ...deps.fetchOptions, method: h.method, headers, body, timeoutMs: Math.min(h.timeoutMs ?? 10_000, 30_000), maxBytes: 1_000_000 });
        err = null; if (last.status < 500 && last.status !== 429) break;
      } catch (e) { err = e; }
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
    if (!last) return { ok: false, error: redact(err instanceof Error ? err.message : "Request failed", secretValues) };
    const text = last.body.toString("utf8");
    let data: unknown = text; if (last.contentType.includes("json")) { try { data = JSON.parse(text); } catch { /* keep text */ } }
    if (h.responseMap) data = Object.fromEntries(Object.entries(h.responseMap).map(([k, p]) => [k, get(data, p)]));
    const out = redact(JSON.stringify(data) ?? "null", secretValues);
    const trimmed = out.length > MAX_RESULT ? out.slice(0, MAX_RESULT) + "…[truncated]" : out;
    const ok = last.status >= 200 && last.status < 300;
    return { ok, status: last.status, data: out.length > MAX_RESULT ? trimmed : JSON.parse(trimmed), ...(ok ? {} : { error: `HTTP ${last.status}` }) };
  } catch (e) { return { ok: false, error: redact(e instanceof Error ? e.message : "Request failed", secretValues) }; }
}

// ---- presets offered by the dashboard (all run through the same hardened executor) ----
export const ACTION_PRESETS: Record<string, { description: string; parameters: object; http?: HttpActionConfig; builtin?: string; requiresConfirmation?: boolean; note?: string }> = {
  slack_notify: { description: "Send a message to the team's Slack channel.", parameters: { type: "object", properties: { text: { type: "string", maxLength: 2000 } }, required: ["text"] }, http: { method: "POST", url: "{{secret.SLACK_WEBHOOK_URL}}", body: { text: "{{args.text}}" } }, note: "Requires secret SLACK_WEBHOOK_URL." },
  zapier_webhook: { description: "Trigger a Zapier/Make webhook with structured data.", parameters: { type: "object", properties: { payload: { type: "object" } }, required: ["payload"] }, http: { method: "POST", url: "https://hooks.zapier.com/hooks/catch/REPLACE_ME/", body: "{{args.payload}}" }, requiresConfirmation: true },
  stripe_lookup: { description: "Look up a customer by email in Stripe (read-only).", parameters: { type: "object", properties: { email: { type: "string", format: "email" } }, required: ["email"] }, http: { method: "GET", url: "https://api.stripe.com/v1/customers?email={{args.email}}&limit=1", auth: { type: "bearer", secret: "STRIPE_SECRET_KEY" }, responseMap: { customer: "data[0]" }, retries: 1 }, note: "Use a restricted read-only Stripe key as STRIPE_SECRET_KEY." },
  web_search: { description: "Search the web for current information.", parameters: { type: "object", properties: { query: { type: "string", maxLength: 300 } }, required: ["query"] }, http: { method: "GET", url: "https://api.search.brave.com/res/v1/web/search?q={{args.query}}&count=5", headers: { "x-subscription-token": "{{secret.BRAVE_API_KEY}}" }, responseMap: { results: "web.results" }, retries: 1 }, note: "Requires secret BRAVE_API_KEY." },
  calendly_booking: { description: "Share the scheduling link so the user can book a meeting.", parameters: { type: "object", properties: {} }, builtin: "calendly_link", http: { method: "GET", url: "https://calendly.com/REPLACE_ME" } },
  collect_lead: { description: "Save a sales lead (contact details) when the user asks to be contacted.", parameters: { type: "object", properties: { email: { type: "string", format: "email" }, name: { type: "string", maxLength: 200 }, phone: { type: "string", maxLength: 50 }, notes: { type: "string", maxLength: 1000 } }, required: ["email"] }, builtin: "collect_lead" },
};

const ESCALATE: ToolDef = { name: "escalate_to_human", description: "Hand the conversation to a human team member. Use ONLY when the user explicitly asks for a person or you cannot help.", parameters: { type: "object", properties: { reason: { type: "string", maxLength: 300 } } } };
const SHOW_UI: ToolDef = { name: "show_ui", description: "Show interactive UI (buttons, card, carousel, or form) in the chat. Provide a declarative spec only; never HTML.", parameters: { type: "object", properties: { spec: { type: "object" } }, required: ["spec"] } };

export function createToolRuntime(deps: ActionDeps): ToolRuntime {
  const { db } = deps;
  const log = (ws: string, ctx: ToolContext, name: string, status: string, args: unknown, result: unknown, error: string | null, ms: number) =>
    withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.actionCalls).values({ workspaceId: ws, agentId: ctx.agentId, conversationId: ctx.conversationId, actionName: name, status, args: redactArgs(args), result: result === undefined ? null : result, error, durationMs: ms }));

  return {
    async list({ workspaceId, agentId }) {
      const rows = await withTenant(db, { workspaceId }, (tx) => tx.select().from(schema.actions).where(and(eq(schema.actions.agentId, agentId), eq(schema.actions.enabled, true))));
      const defs: ToolDef[] = rows.map((a) => ({ name: a.name, description: a.description, parameters: { additionalProperties: false, ...(a.parameters as object) } }));
      const loaded = await loadAgentConfig(db, workspaceId, agentId);
      if (loaded?.config.handoff.onUserRequest && !defs.some((d) => d.name === ESCALATE.name)) defs.push(ESCALATE);
      if (loaded?.config.enableInteractiveUi) defs.push(SHOW_UI);
      return defs;
    },

    async execute(call: ToolCall, ctx: ToolContext, opts?: { confirmed?: boolean }): Promise<ToolOutcome> {
      const ws = ctx.workspaceId; const t0 = Date.now();
      if (call.name === "show_ui") return { kind: "result", result: { ok: true, ui: (call.args as { spec?: unknown }).spec } };
      const [a] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.actions).where(and(eq(schema.actions.agentId, ctx.agentId), eq(schema.actions.name, call.name), eq(schema.actions.enabled, true))));

      if (!a) {
        if (call.name === "escalate_to_human") { const reason = String((call.args as { reason?: string }).reason ?? "User requested a human").slice(0, 300); await (deps.escalate ?? defaultEscalate(db))(ctx, reason); await log(ws, ctx, call.name, "ok", call.args, { escalated: true }, null, Date.now() - t0); return { kind: "handoff", reason, result: { ok: true } }; }
        return { kind: "result", result: { ok: false, error: `Unknown tool ${call.name}` } };
      }
      const v = validator(`${a.id}`, { additionalProperties: false, ...(a.parameters as object) });
      if (!v(call.args)) { const msg = `Invalid arguments: ${v.errors?.[0]?.instancePath || "(root)"} ${v.errors?.[0]?.message ?? ""}`.trim(); await log(ws, ctx, a.name, "invalid_args", call.args, null, msg, Date.now() - t0); return { kind: "result", result: { ok: false, error: msg } }; }
      if (!(await deps.rateLimit(`action:${a.id}`, a.rateLimitPerMin, 60))) { await log(ws, ctx, a.name, "rate_limited", call.args, null, "rate limited", 0); return { kind: "result", result: { ok: false, error: "This action is rate limited. Try again shortly." } }; }
      if (a.kind === "client") return { kind: "client", action: { name: a.name, args: call.args } };

      if (a.requiresConfirmation && !opts?.confirmed) {
        const summary = `${a.description} (${a.name}: ${JSON.stringify(call.args).slice(0, 300)})`;
        const [p] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.pendingConfirmations).values({ workspaceId: ws, agentId: ctx.agentId, conversationId: ctx.conversationId, actionId: a.id, actionName: a.name, toolCallId: call.id, args: call.args, summary }).returning({ id: schema.pendingConfirmations.id }));
        await log(ws, ctx, a.name, "pending_confirmation", call.args, null, null, Date.now() - t0);
        return { kind: "confirmation", confirmationId: p!.id, summary: `Please confirm: ${summary}` };
      }

      let result: { ok: boolean; [k: string]: unknown };
      if (a.builtin === "collect_lead") {
        const args = call.args as { email: string; name?: string; phone?: string; notes?: string };
        const [lead] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.leads).values({ workspaceId: ws, agentId: ctx.agentId, conversationId: ctx.conversationId, contactId: ctx.contactId, email: args.email, name: args.name ?? null, phone: args.phone ?? null, data: { notes: args.notes ?? null } }).returning({ id: schema.leads.id }));
        await deps.emit?.("lead.submitted", ws, { lead_id: lead!.id, email: args.email, name: args.name ?? null, conversation_id: ctx.conversationId });
        result = { ok: true, message: "Thanks! I've passed your details to our team and they'll be in touch." };
      } else if (a.builtin === "calendly_link") {
        const url = (a.http as HttpActionConfig | null)?.url; result = { ok: true, message: `You can book a time here: ${url}`, url };
      } else if (a.http) {
        const r = await runHttpAction(deps, ws, a.http as HttpActionConfig, call.args);
        result = r;
      } else result = { ok: false, error: "Action is not configured" };
      await log(ws, ctx, a.name, result.ok ? "ok" : "error", call.args, result.ok ? result : null, result.ok ? null : String(result.error ?? "error"), Date.now() - t0);
      return { kind: "result", result };
    },
  };
}

/** Stops obvious secrets/PII-ish keys from being persisted in the call audit trail. */
function redactArgs(args: unknown): unknown {
  if (!args || typeof args !== "object") return args ?? {};
  return Object.fromEntries(Object.entries(args as Record<string, unknown>).map(([k, v]) => [k, /pass|secret|token|key|card|cvv|ssn/i.test(k) ? "[redacted]" : v]));
}

export const defaultEscalate = (db: Db) => async (ctx: ToolContext, reason: string) => {
  const loaded = await loadAgentConfig(db, ctx.workspaceId, ctx.agentId);
  await escalateConversation(db, { workspaceId: ctx.workspaceId, agentId: ctx.agentId, conversationId: ctx.conversationId }, reason, loaded?.config.handoff.slaFirstResponseMinutes ?? 15);
};
