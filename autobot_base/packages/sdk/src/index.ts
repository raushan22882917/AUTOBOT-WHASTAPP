export class AgentbaseError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string, readonly details?: unknown) { super(message); this.name = "AgentbaseError"; }
}

export interface Agent { id: string; name: string; instructions: string; config: Record<string, unknown>; version: number; publicKey: string; createdAt: string; updatedAt: string }
export interface Page<T> { data: T[]; next_cursor: string | null }
export interface Citation { index: number; source_id: string; title: string; url?: string | null; snippet: string }
export interface ChatResult {
  conversation_id: string; message: { id: string | null; content: string }; citations: Citation[]; tool_calls: unknown[];
  handoff: string | null; finish_reason: string; usage: { inputTokens: number; outputTokens: number; credits: number }; credits_warning: boolean;
}
export type ChatEvent =
  | { type: "conversation"; conversationId: string; userMessageId: string }
  | { type: "text-delta"; text: string }
  | { type: "tool-call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool-result"; id: string; name: string; result: unknown }
  | { type: "citation"; index: number; sourceId: string; title: string; url?: string; snippet: string }
  | { type: "ui"; spec: unknown }
  | { type: "handoff"; reason: string }
  | { type: "confirmation-required"; confirmationId: string; summary: string; toolCallId: string }
  | { type: "client-action"; toolCallId: string; name: string; args: Record<string, unknown> }
  | { type: "finish"; messageId: string | null; reason: string; usage: { inputTokens: number; outputTokens: number; credits: number } }
  | { type: "error"; code: string; message: string };

export interface ClientOptions { apiKey: string; workspaceId: string; baseUrl?: string; fetch?: typeof fetch; maxRetries?: number }
export interface RequestOptions { idempotencyKey?: string; signal?: AbortSignal }

export class Agentbase {
  constructor(private o: ClientOptions) {}
  private get base() { return `${(this.o.baseUrl ?? "https://api.agentbase.dev").replace(/\/$/, "")}/v1/workspaces/${this.o.workspaceId}`; }

  private async raw(method: string, path: string, body?: unknown, opt: RequestOptions = {}, extra: Record<string, string> = {}): Promise<Response> {
    const f = this.o.fetch ?? fetch; const max = this.o.maxRetries ?? 2;
    for (let attempt = 0; ; attempt++) {
      const res = await f(`${this.base}${path}`, { method, signal: opt.signal, headers: { authorization: `Bearer ${this.o.apiKey}`, ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }), ...(opt.idempotencyKey ? { "idempotency-key": opt.idempotencyKey } : {}), ...extra }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
      // Retry only when safe: 429/5xx on GET, or any method when an idempotency key makes replays harmless.
      if ((res.status === 429 || res.status >= 502) && attempt < max && (method === "GET" || opt.idempotencyKey)) {
        const wait = Number(res.headers.get("retry-after")) || 2 ** attempt * 0.5; await new Promise((r) => setTimeout(r, wait * 1000)); continue;
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string; request_id?: string; details?: unknown } };
        throw new AgentbaseError(res.status, j.error?.code ?? "unknown", j.error?.message ?? res.statusText, j.error?.request_id, j.error?.details);
      }
      return res;
    }
  }
  private async json<T>(method: string, path: string, body?: unknown, opt?: RequestOptions): Promise<T> {
    const res = await this.raw(method, path, body, opt);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }

  agents = {
    list: (q: { limit?: number; cursor?: string } = {}) => this.json<Page<Agent>>("GET", `/agents${qs(q)}`),
    /** Iterates every agent across pages. */
    async *iterate(this: { list: (q: { limit?: number; cursor?: string }) => Promise<Page<Agent>> }) { let cursor: string | undefined; do { const p = await this.list({ limit: 100, cursor }); yield* p.data; cursor = p.next_cursor ?? undefined; } while (cursor); },
    create: (b: { name: string; instructions?: string }, o?: RequestOptions) => this.json<{ agent: Agent }>("POST", "/agents", b, o).then((r) => r.agent),
    get: (id: string) => this.json<{ agent: Agent }>("GET", `/agents/${id}`).then((r) => r.agent),
    update: (id: string, b: { name?: string; instructions?: string; config?: Record<string, unknown>; note?: string }) => this.json<{ agent: Agent }>("PATCH", `/agents/${id}`, b).then((r) => r.agent),
    delete: (id: string) => this.json<void>("DELETE", `/agents/${id}`),
  };

  sources = {
    list: (agentId: string) => this.json<{ data: Record<string, unknown>[] }>("GET", `/agents/${agentId}/sources`).then((r) => r.data),
    createText: (agentId: string, title: string, text: string) => this.json<{ source: { id: string; status: string } }>("POST", `/agents/${agentId}/sources`, { type: "text", title, text }).then((r) => r.source),
    createQa: (agentId: string, title: string, pairs: { q: string; a: string }[]) => this.json<{ source: { id: string } }>("POST", `/agents/${agentId}/sources`, { type: "qa", title, pairs }).then((r) => r.source),
    createUrl: (agentId: string, url: string, o: { crawl?: boolean; maxPages?: number; maxDepth?: number; recrawl?: "daily" | "weekly" } = {}) => this.json<{ source: { id: string } }>("POST", `/agents/${agentId}/sources`, o.crawl ? { type: "crawl", url, maxPages: o.maxPages, maxDepth: o.maxDepth, recrawl: o.recrawl } : { type: "url", url, recrawl: o.recrawl }).then((r) => r.source),
    upload: (agentId: string, file: Blob, filename: string) => { const fd = new FormData(); fd.set("file", file, filename); return this.json<{ source: { id: string } }>("POST", `/agents/${agentId}/sources/file`, fd).then((r) => r.source); },
    get: (agentId: string, id: string) => this.json<{ source: { id: string; status: string; error: string | null } }>("GET", `/agents/${agentId}/sources/${id}`).then((r) => r.source),
    delete: (agentId: string, id: string) => this.json<void>("DELETE", `/agents/${agentId}/sources/${id}`),
    /** Polls until the source is ready (or throws if ingestion failed). */
    async waitUntilReady(agentId: string, id: string, { timeoutMs = 120_000, intervalMs = 1000 } = {}) {
      const start = Date.now();
      for (;;) { const s = await this.get(agentId, id); if (s.status === "ready") return s; if (s.status === "failed") throw new AgentbaseError(422, "ingestion_failed", s.error ?? "Ingestion failed"); if (Date.now() - start > timeoutMs) throw new AgentbaseError(408, "timeout", "Timed out waiting for source"); await new Promise((r) => setTimeout(r, intervalMs)); }
    },
  };

  chat = (agentId: string, b: { message: string; conversationId?: string; contactId?: string; metadata?: Record<string, unknown> }, o?: RequestOptions) =>
    this.json<ChatResult>("POST", `/agents/${agentId}/chat`, { message: b.message, conversation_id: b.conversationId, contact_id: b.contactId, metadata: b.metadata }, o);

  /** Streams typed events as they arrive (Server-Sent Events). */
  async *chatStream(agentId: string, b: { message: string; conversationId?: string; contactId?: string }, o?: RequestOptions): AsyncGenerator<ChatEvent> {
    const res = await this.raw("POST", `/agents/${agentId}/chat`, { message: b.message, conversation_id: b.conversationId, contact_id: b.contactId, stream: true }, o);
    if (!res.body) return;
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const type = /^event: (.*)$/m.exec(block)?.[1]; const data = /^data: (.*)$/m.exec(block)?.[1];
        if (type && data) yield { type, ...(JSON.parse(data) as object) } as ChatEvent;
      }
    }
  }
  confirm = (conversationId: string, confirmationId: string, approve: boolean) => this.json<ChatResult>("POST", `/conversations/${conversationId}/confirm`, { confirmation_id: confirmationId, approve });
  submitToolResult = (conversationId: string, toolCallId: string, result: unknown) => this.json<ChatResult>("POST", `/conversations/${conversationId}/tool-result`, { tool_call_id: toolCallId, result });

  conversations = {
    list: (q: { agent_id?: string; channel?: string; status?: string; q?: string; limit?: number; cursor?: string } = {}) => this.json<Page<{ id: string; channel: string; status: string; title: string | null }>>("GET", `/conversations${qs(q)}`),
    messages: (id: string) => this.json<{ data: { id: string; role: string; content: string }[] }>("GET", `/conversations/${id}/messages`).then((r) => r.data),
  };
  feedback = (messageId: string, rating: 1 | -1, comment?: string) => this.json<void>("POST", `/messages/${messageId}/feedback`, { rating, comment });
  contacts = {
    bulkCreate: (contacts: { external_id?: string; email?: string; name?: string; attributes?: Record<string, string | number | boolean | null> }[]) => this.json<{ ids: string[] }>("POST", "/contacts", { contacts }),
  };
  leads = { list: () => this.json<{ data: { id: string; email: string | null }[] }>("GET", "/leads").then((r) => r.data) };
  usage = () => this.json<{ month: { credits: number; input_tokens: number; output_tokens: number; turns: number }; plan: string }>("GET", "/usage");
}

const qs = (q: Record<string, unknown>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ""; };

/** Verifies an Agentbase webhook (`X-Agentbase-Signature: t=<ts>,v1=<hmac>`). Reject stale timestamps to stop replays. */
export async function verifyWebhook(secret: string, rawBody: string, header: string, toleranceSec = 300, now = Date.now()): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const ts = Number(parts.t); if (!ts || !parts.v1 || Math.abs(now / 1000 - ts) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${rawBody}`)));
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== parts.v1.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  return diff === 0;
}

/** Preferred names after the rebrand; the originals remain exported for compatibility. */
export { Agentbase as Convoro, AgentbaseError as ConvoroError };
