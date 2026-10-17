export class AgentbaseError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId?: string) {
    super(message);
  }
}

export interface Agent { id: string; name: string; instructions: string; createdAt: string; updatedAt: string }
export interface Page<T> { data: T[]; next_cursor: string | null }

/** Minimal hand-written client for Phase 1; to be replaced by generation from the OpenAPI spec (Phase 8). */
export class Agentbase {
  constructor(private opts: { apiKey: string; workspaceId: string; baseUrl?: string; fetch?: typeof fetch }) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const f = this.opts.fetch ?? fetch;
    const res = await f(`${this.opts.baseUrl ?? "https://api.agentbase.dev"}/v1/workspaces/${this.opts.workspaceId}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.opts.apiKey}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const json = (await res.json()) as { error?: { code: string; message: string; request_id?: string } };
    if (!res.ok) throw new AgentbaseError(res.status, json.error?.code ?? "unknown", json.error?.message ?? res.statusText, json.error?.request_id);
    return json as T;
  }

  agents = {
    list: (q: { limit?: number; cursor?: string } = {}) => {
      const p = new URLSearchParams();
      if (q.limit) p.set("limit", String(q.limit));
      if (q.cursor) p.set("cursor", q.cursor);
      return this.req<Page<Agent>>("GET", `/agents?${p}`);
    },
    create: (b: { name: string; instructions?: string }) => this.req<{ agent: Agent }>("POST", "/agents", b),
    get: (id: string) => this.req<{ agent: Agent }>("GET", `/agents/${id}`),
  };
}
