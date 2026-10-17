export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method, headers: body === undefined || body instanceof FormData ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith("/auth/")) { window.location.href = "/login"; throw new ApiError(401, "Signed out"); }
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string; details?: { message?: string; code?: string } | { message: string }[] } };
  if (!res.ok) {
    const d = j.error?.details;
    throw new ApiError(res.status, (Array.isArray(d) ? d[0]?.message : undefined) ?? j.error?.message ?? res.statusText, (d && !Array.isArray(d) ? d.code : undefined) ?? j.error?.code);
  }
  return j as T;
}

/** POSTs and parses an SSE response, calling onEvent for each typed event. */
export async function sse(path: string, body: unknown, onEvent: (type: string, data: Record<string, any>) => void, signal?: AbortSignal) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetch(`/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new ApiError(res.status, j.error?.message ?? res.statusText);
  }
  await readSse(res, onEvent);
}
export async function readSse(res: Response, onEvent: (type: string, data: Record<string, any>) => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = "";
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const type = /^event: (.*)$/m.exec(block)?.[1]; const data = /^data: (.*)$/m.exec(block)?.[1];
      if (type && data) { try { onEvent(type, JSON.parse(data)); } catch { /* ignore malformed */ } }
    }
  }
}

export type Role = "owner" | "admin" | "agent_editor" | "support_agent" | "viewer";
export interface Workspace { id: string; name: string; slug: string; role: Role }
export const ROLES: Role[] = ["owner", "admin", "agent_editor", "support_agent", "viewer"];
export const SCOPES = ["workspace:read", "workspace:manage", "members:read", "members:manage", "agents:read", "agents:write", "chat:write", "conversations:read", "conversations:write", "audit:read"] as const;
export const isAdmin = (r: Role) => r === "owner" || r === "admin";
export const canWriteAgents = (r: Role) => isAdmin(r) || r === "agent_editor";
export const canWorkInbox = (r: Role) => isAdmin(r) || r === "support_agent";
export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 38);

export interface Agent { id: string; name: string; instructions: string; config: Record<string, any>; version: number; published?: boolean; publicKey: string; updatedAt: string } // eslint-disable-line @typescript-eslint/no-explicit-any
