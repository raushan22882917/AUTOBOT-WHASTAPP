export const ROLES = ["owner", "admin", "agent_editor", "support_agent", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "workspace:read",
  "workspace:manage",
  "members:read",
  "members:manage",
  "apikeys:manage",
  "agents:read",
  "agents:write",
  "chat:write",
  "conversations:read",
  "conversations:write",
  "audit:read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];
const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  admin: ALL,
  agent_editor: ["workspace:read", "members:read", "agents:read", "agents:write", "chat:write", "conversations:read"],
  support_agent: ["workspace:read", "members:read", "agents:read", "chat:write", "conversations:read", "conversations:write"],
  viewer: ["workspace:read", "agents:read", "conversations:read"],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** API key scopes are the same vocabulary as permissions; a key never exceeds its scopes. */
export function scopesAllow(scopes: readonly string[], permission: Permission): boolean {
  return scopes.includes(permission);
}

/** Only owners may grant or remove the owner role. */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (target === "owner") return actor === "owner";
  return actor === "owner" || actor === "admin";
}
