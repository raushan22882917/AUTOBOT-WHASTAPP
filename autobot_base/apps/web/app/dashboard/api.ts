export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method, headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) { window.location.href = "/login"; throw new ApiError(401, "Signed out"); }
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; details?: { message: string }[] } };
  if (!res.ok) throw new ApiError(res.status, j.error?.details?.[0]?.message ?? j.error?.message ?? res.statusText);
  return j as T;
}

export interface Workspace { id: string; name: string; slug: string; role: Role }
export type Role = "owner" | "admin" | "agent_editor" | "support_agent" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "agent_editor", "support_agent", "viewer"];
export const SCOPES = ["workspace:read", "workspace:manage", "members:read", "members:manage", "agents:read", "agents:write", "audit:read"] as const;

export const isAdmin = (r: Role) => r === "owner" || r === "admin";
export const canWriteAgents = (r: Role) => isAdmin(r) || r === "agent_editor";
export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 38);
