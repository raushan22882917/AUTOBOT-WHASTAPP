import type { Hono } from "hono";
import type { Env } from "./http.js";

type Method = "get" | "post" | "patch" | "delete";
interface Op { m: Method; p: string; tag: string; s: string; scope?: string; req?: string; res?: string; public?: boolean; stream?: boolean; status?: number; q?: string[] }

const W = "/v1/workspaces/{wid}";
const A = `${W}/agents/{aid}`;
const ops: Op[] = [
  // auth & account
  { m: "post", p: "/v1/auth/signup", tag: "Auth", s: "Create an account", req: "Credentials", status: 201, public: true },
  { m: "post", p: "/v1/auth/login", tag: "Auth", s: "Log in (sets a session cookie)", req: "Credentials", public: true },
  { m: "post", p: "/v1/auth/logout", tag: "Auth", s: "Log out", status: 204 },
  { m: "post", p: "/v1/auth/verify-email", tag: "Auth", s: "Verify an email address", status: 204, public: true },
  { m: "post", p: "/v1/auth/forgot-password", tag: "Auth", s: "Request a password reset email", status: 202, public: true },
  { m: "post", p: "/v1/auth/reset-password", tag: "Auth", s: "Reset a password (revokes all sessions)", status: 204, public: true },
  { m: "get", p: "/v1/auth/sessions", tag: "Auth", s: "List your sessions" },
  { m: "delete", p: "/v1/auth/sessions/{id}", tag: "Auth", s: "Revoke a session", status: 204 },
  { m: "get", p: "/v1/me", tag: "Auth", s: "Current user", res: "Me" },
  { m: "post", p: "/v1/auth/login/mfa", tag: "Auth", s: "Complete login with a TOTP or backup code", public: true },
  { m: "post", p: "/v1/auth/mfa/setup", tag: "Auth", s: "Begin TOTP enrolment (returns secret and otpauth URL)" },
  { m: "post", p: "/v1/auth/mfa/enable", tag: "Auth", s: "Confirm TOTP enrolment (returns one-time backup codes)" },
  { m: "post", p: "/v1/auth/mfa/disable", tag: "Auth", s: "Disable TOTP (requires password and a code)", status: 204 },
  { m: "post", p: "/v1/auth/magic-link", tag: "Auth", s: "Email a one-time sign-in link", status: 202, public: true },
  { m: "post", p: "/v1/auth/magic-link/verify", tag: "Auth", s: "Redeem a magic-link token", public: true },
  { m: "get", p: "/v1/models", tag: "Agents", s: "Models available on this deployment" },
  { m: "post", p: "/v1/invitations/accept", tag: "Workspaces", s: "Accept an invitation" },
  // workspaces
  { m: "get", p: "/v1/workspaces", tag: "Workspaces", s: "List your workspaces" },
  { m: "post", p: "/v1/workspaces", tag: "Workspaces", s: "Create a workspace", status: 201 },
  { m: "get", p: `${W}/members`, tag: "Workspaces", s: "List members", scope: "members:read" },
  { m: "patch", p: `${W}/members/{uid}`, tag: "Workspaces", s: "Change a member's role", scope: "members:manage" },
  { m: "delete", p: `${W}/members/{uid}`, tag: "Workspaces", s: "Remove a member", scope: "members:manage", status: 204 },
  { m: "post", p: `${W}/invitations`, tag: "Workspaces", s: "Invite a member", scope: "members:manage", status: 201 },
  { m: "get", p: `${W}/api-keys`, tag: "API keys", s: "List API keys (user session only)", scope: "apikeys:manage" },
  { m: "post", p: `${W}/api-keys`, tag: "API keys", s: "Create an API key (secret shown once)", scope: "apikeys:manage", status: 201 },
  { m: "delete", p: `${W}/api-keys/{id}`, tag: "API keys", s: "Revoke an API key", scope: "apikeys:manage", status: 204 },
  { m: "get", p: `${W}/privacy`, tag: "Privacy", s: "Retention, PII redaction and HIPAA settings", scope: "apikeys:manage" },
  { m: "patch", p: `${W}/privacy`, tag: "Privacy", s: "Update retention, redaction and HIPAA mode", scope: "apikeys:manage" },
  { m: "get", p: `${W}/contacts/{id}/export`, tag: "Privacy", s: "GDPR: export everything held about a contact", scope: "apikeys:manage" },
  { m: "delete", p: `${W}/contacts/{id}`, tag: "Privacy", s: "GDPR: delete a contact and all linked data (returns a verified receipt)", scope: "apikeys:manage" },
  { m: "post", p: `${W}/export`, tag: "Privacy", s: "Export the whole workspace as JSON (no secrets)", scope: "apikeys:manage" },
  { m: "delete", p: `${W}`, tag: "Privacy", s: "Permanently delete the workspace (owner; requires confirm_slug)" },
  { m: "get", p: `${W}/audit-logs`, tag: "Workspaces", s: "Audit log", scope: "audit:read" },
  { m: "get", p: `${W}/usage`, tag: "Usage", s: "Monthly credit and token usage", scope: "workspace:read", res: "Usage" },
  { m: "get", p: `${W}/analytics`, tag: "Usage", s: "Analytics overview (JSON or CSV)", scope: "conversations:read", q: ["from", "to", "agent_id", "format"] },
  // agents
  { m: "get", p: `${W}/agents`, tag: "Agents", s: "List agents", scope: "agents:read", res: "AgentList", q: ["limit", "cursor"] },
  { m: "post", p: `${W}/agents`, tag: "Agents", s: "Create an agent", scope: "agents:write", req: "AgentCreate", res: "AgentEnvelope", status: 201 },
  { m: "get", p: `${W}/agents/{id}`, tag: "Agents", s: "Get an agent", scope: "agents:read", res: "AgentEnvelope" },
  { m: "patch", p: `${W}/agents/{id}`, tag: "Agents", s: "Update an agent (creates a new version)", scope: "agents:write", res: "AgentEnvelope" },
  { m: "delete", p: `${W}/agents/{id}`, tag: "Agents", s: "Delete an agent", scope: "agents:write", status: 204 },
  { m: "post", p: `${W}/agents/{id}/publish`, tag: "Agents", s: "Publish an agent publicly (requires a paid plan and a ready source)", scope: "agents:write" },
  { m: "post", p: `${W}/agents/{id}/unpublish`, tag: "Agents", s: "Take an agent offline", scope: "agents:write" },
  { m: "get", p: `${W}/agents/{id}/versions`, tag: "Agents", s: "List config versions", scope: "agents:read" },
  { m: "post", p: `${W}/agents/{id}/versions/{v}/rollback`, tag: "Agents", s: "Roll back to a version", scope: "agents:write" },
  { m: "get", p: `${A}/embed`, tag: "Widget", s: "Embed snippet and public key", scope: "agents:read" },
  { m: "get", p: `${A}/identity-secret`, tag: "Widget", s: "Identity-verification secret (admin, user session)", scope: "apikeys:manage" },
  { m: "post", p: `${A}/identity-secret/rotate`, tag: "Widget", s: "Rotate the identity secret", scope: "apikeys:manage" },
  // knowledge
  { m: "get", p: `${A}/sources`, tag: "Knowledge", s: "List sources", scope: "agents:read" },
  { m: "post", p: `${A}/sources`, tag: "Knowledge", s: "Create a text, Q&A, URL or crawl source", scope: "agents:write", req: "SourceCreate", status: 201 },
  { m: "post", p: `${A}/sources/file`, tag: "Knowledge", s: "Upload a file source (multipart, 10 MB max)", scope: "agents:write", status: 201 },
  { m: "get", p: `${A}/sources/{id}`, tag: "Knowledge", s: "Get a source and its ingestion status", scope: "agents:read" },
  { m: "patch", p: `${A}/sources/{id}`, tag: "Knowledge", s: "Update title or re-crawl schedule", scope: "agents:write" },
  { m: "delete", p: `${A}/sources/{id}`, tag: "Knowledge", s: "Delete a source and its chunks", scope: "agents:write", status: 204 },
  { m: "post", p: `${A}/sources/{id}/retry`, tag: "Knowledge", s: "Re-run ingestion", scope: "agents:write", status: 202 },
  { m: "post", p: `${A}/search`, tag: "Knowledge", s: "Hybrid search over an agent's knowledge", scope: "agents:read" },
  { m: "post", p: `${A}/improve`, tag: "Knowledge", s: "Turn an unanswered question into a Q&A source", scope: "agents:write", status: 202 },
  // chat
  { m: "post", p: `${A}/chat`, tag: "Chat", s: "Chat with an agent (JSON, or SSE when stream=true)", scope: "chat:write", req: "ChatRequest", res: "ChatResponse", stream: true },
  { m: "get", p: `${W}/conversations`, tag: "Conversations", s: "List and search conversations", scope: "conversations:read", res: "ConversationList", q: ["agent_id", "channel", "status", "contact_id", "q", "from", "to", "limit", "cursor"] },
  { m: "get", p: `${W}/conversations/export`, tag: "Conversations", s: "Export conversations (JSON or CSV)", scope: "conversations:read", q: ["format"] },
  { m: "get", p: `${W}/conversations/{id}`, tag: "Conversations", s: "Get a conversation", scope: "conversations:read" },
  { m: "delete", p: `${W}/conversations/{id}`, tag: "Conversations", s: "Delete a conversation", scope: "conversations:write", status: 204 },
  { m: "get", p: `${W}/conversations/{id}/messages`, tag: "Conversations", s: "List messages", scope: "conversations:read" },
  { m: "post", p: `${W}/conversations/{id}/retry`, tag: "Chat", s: "Regenerate the last answer", scope: "chat:write", stream: true },
  { m: "post", p: `${W}/conversations/{id}/confirm`, tag: "Chat", s: "Approve or deny a pending action", scope: "chat:write", stream: true },
  { m: "post", p: `${W}/conversations/{id}/tool-result`, tag: "Chat", s: "Return the result of a client-side action", scope: "chat:write", stream: true },
  { m: "get", p: `${W}/conversations/{id}/procedure-runs`, tag: "Procedures", s: "Procedure execution traces", scope: "conversations:read" },
  { m: "post", p: `${W}/messages/{id}/feedback`, tag: "Conversations", s: "Rate an assistant message", scope: "chat:write", status: 204 },
  { m: "post", p: `${W}/contacts`, tag: "Contacts", s: "Bulk upsert up to 1000 contacts", scope: "conversations:write", status: 201 },
  { m: "get", p: `${W}/contacts`, tag: "Contacts", s: "List contacts", scope: "conversations:read" },
  { m: "patch", p: `${W}/contacts/{id}`, tag: "Contacts", s: "Update a contact and its attributes", scope: "conversations:write" },
  { m: "get", p: `${W}/leads`, tag: "Contacts", s: "List leads", scope: "conversations:read" },
  // evals
  { m: "get", p: `${A}/evals`, tag: "Evaluation", s: "Golden cases and recent runs", scope: "agents:read" },
  { m: "post", p: `${A}/evals`, tag: "Evaluation", s: "Add a golden case", scope: "agents:write", status: 201 },
  { m: "delete", p: `${A}/evals/{id}`, tag: "Evaluation", s: "Delete a golden case", scope: "agents:write", status: 204 },
  { m: "post", p: `${A}/evals/run`, tag: "Evaluation", s: "Run all golden cases (optionally with a draft config)", scope: "agents:write" },
  // actions & procedures
  { m: "get", p: `${W}/action-presets`, tag: "Actions", s: "Built-in action presets", scope: "agents:read" },
  { m: "get", p: `${A}/actions`, tag: "Actions", s: "List actions", scope: "agents:read" },
  { m: "post", p: `${A}/actions`, tag: "Actions", s: "Create a custom action", scope: "agents:write", status: 201 },
  { m: "post", p: `${A}/actions/from-preset`, tag: "Actions", s: "Create an action from a preset", scope: "agents:write", status: 201 },
  { m: "patch", p: `${A}/actions/{id}`, tag: "Actions", s: "Update an action", scope: "agents:write" },
  { m: "delete", p: `${A}/actions/{id}`, tag: "Actions", s: "Delete an action", scope: "agents:write", status: 204 },
  { m: "get", p: `${W}/action-calls`, tag: "Actions", s: "Action call audit trail", scope: "audit:read" },
  { m: "get", p: `${W}/secrets`, tag: "Actions", s: "List secret names (values are never returned)", scope: "apikeys:manage" },
  { m: "post", p: `${W}/secrets`, tag: "Actions", s: "Create or replace a secret (write-only)", scope: "apikeys:manage", status: 201 },
  { m: "delete", p: `${W}/secrets/{name}`, tag: "Actions", s: "Delete a secret", scope: "apikeys:manage", status: 204 },
  { m: "get", p: `${A}/procedures`, tag: "Procedures", s: "List procedures", scope: "agents:read" },
  { m: "post", p: `${A}/procedures`, tag: "Procedures", s: "Create a procedure from plain-language steps", scope: "agents:write", status: 201 },
  { m: "post", p: `${A}/procedures/compile`, tag: "Procedures", s: "Preview compilation and warnings", scope: "agents:read" },
  { m: "delete", p: `${A}/procedures/{id}`, tag: "Procedures", s: "Delete a procedure", scope: "agents:write", status: 204 },
  // helpdesk
  { m: "get", p: `${W}/tickets`, tag: "Helpdesk", s: "Inbox: list tickets", scope: "conversations:read", q: ["status", "assignee", "overdue", "limit"] },
  { m: "get", p: `${W}/tickets/{id}`, tag: "Helpdesk", s: "Ticket with messages and internal notes", scope: "conversations:read" },
  { m: "patch", p: `${W}/tickets/{id}`, tag: "Helpdesk", s: "Update status or priority", scope: "conversations:write" },
  { m: "post", p: `${W}/tickets/{id}/assign`, tag: "Helpdesk", s: "Assign a ticket", scope: "conversations:write" },
  { m: "post", p: `${W}/tickets/{id}/claim`, tag: "Helpdesk", s: "Claim a ticket", scope: "conversations:write" },
  { m: "post", p: `${W}/tickets/{id}/notes`, tag: "Helpdesk", s: "Add an internal note", scope: "conversations:write", status: 201 },
  { m: "post", p: `${W}/conversations/{id}/takeover`, tag: "Helpdesk", s: "Take over a live conversation (agent pauses)", scope: "conversations:write" },
  { m: "post", p: `${W}/conversations/{id}/handback`, tag: "Helpdesk", s: "Hand the conversation back to the agent", scope: "conversations:write", status: 204 },
  { m: "post", p: `${W}/conversations/{id}/human-reply`, tag: "Helpdesk", s: "Reply as a human", scope: "conversations:write", status: 201 },
  { m: "get", p: `${W}/canned-replies`, tag: "Helpdesk", s: "List canned replies", scope: "conversations:read" },
  { m: "post", p: `${W}/canned-replies`, tag: "Helpdesk", s: "Create a canned reply", scope: "conversations:write", status: 201 },
  { m: "delete", p: `${W}/canned-replies/{id}`, tag: "Helpdesk", s: "Delete a canned reply", scope: "conversations:write", status: 204 },
  { m: "get", p: `${W}/presence`, tag: "Helpdesk", s: "Who is online", scope: "conversations:read" },
  { m: "post", p: `${W}/presence`, tag: "Helpdesk", s: "Presence heartbeat (every <60s)", scope: "conversations:read", status: 204 },
  { m: "get", p: `${W}/events`, tag: "Helpdesk", s: "Realtime staff event stream (SSE)", scope: "conversations:read", stream: true },
  { m: "post", p: `${W}/conversations/{id}/summarize`, tag: "Backstage", s: "Summarize a conversation", scope: "conversations:read" },
  { m: "post", p: `${W}/conversations/{id}/draft-reply`, tag: "Backstage", s: "Draft a reply from the knowledge base", scope: "conversations:write" },
  { m: "get", p: `${W}/backstage/customers`, tag: "Backstage", s: "Customer lookup", scope: "conversations:read", q: ["q"] },
  // channels
  { m: "get", p: `${W}/channels`, tag: "Channels", s: "List channels", scope: "agents:read" },
  { m: "post", p: `${W}/channels`, tag: "Channels", s: "Connect a channel", scope: "apikeys:manage", status: 201 },
  { m: "patch", p: `${W}/channels/{id}`, tag: "Channels", s: "Enable or disable a channel", scope: "agents:write" },
  { m: "delete", p: `${W}/channels/{id}`, tag: "Channels", s: "Delete a channel", scope: "agents:write", status: 204 },
  { m: "get", p: `${W}/channels/{id}/events`, tag: "Channels", s: "Recent inbound/outbound events", scope: "audit:read" },
  { m: "get", p: "/channels/hooks/{type}/{token}", tag: "Channels", s: "Provider subscription handshake (Meta)", public: true },
  { m: "post", p: "/channels/hooks/{type}/{token}", tag: "Channels", s: "Provider webhook receiver", public: true },
  // platform
  { m: "get", p: `${W}/webhooks`, tag: "Webhooks", s: "List webhooks", scope: "apikeys:manage" },
  { m: "post", p: `${W}/webhooks`, tag: "Webhooks", s: "Create a webhook (signing secret shown once)", scope: "apikeys:manage", status: 201 },
  { m: "patch", p: `${W}/webhooks/{id}`, tag: "Webhooks", s: "Enable/disable or change events", scope: "apikeys:manage" },
  { m: "delete", p: `${W}/webhooks/{id}`, tag: "Webhooks", s: "Delete a webhook", scope: "apikeys:manage", status: 204 },
  { m: "get", p: `${W}/webhooks/{id}/deliveries`, tag: "Webhooks", s: "Delivery log", scope: "apikeys:manage" },
  { m: "post", p: `${W}/webhooks/{id}/test`, tag: "Webhooks", s: "Send a ping event", scope: "apikeys:manage" },
  { m: "post", p: `${W}/webhooks/deliveries/{id}/replay`, tag: "Webhooks", s: "Replay a delivery", scope: "apikeys:manage" },
  { m: "get", p: `${W}/billing`, tag: "Billing", s: "Plan, limits and credits", scope: "workspace:read" },
  { m: "patch", p: `${W}/billing/spend-cap`, tag: "Billing", s: "Set a monthly credit spend cap", scope: "apikeys:manage" },
  { m: "post", p: `${W}/billing/checkout`, tag: "Billing", s: "Start a Stripe Checkout session", scope: "apikeys:manage" },
  { m: "post", p: `${W}/billing/portal`, tag: "Billing", s: "Open the Stripe billing portal", scope: "apikeys:manage" },
  { m: "get", p: `${W}/billing/details`, tag: "Billing", s: "GST billing details", scope: "apikeys:manage" },
  { m: "patch", p: `${W}/billing/details`, tag: "Billing", s: "Set legal name, GSTIN, address, state", scope: "apikeys:manage" },
  { m: "post", p: `${W}/billing/razorpay/subscribe`, tag: "Billing", s: "Start a Razorpay subscription (INR, UPI/cards/netbanking)", scope: "apikeys:manage" },
  { m: "post", p: `${W}/billing/razorpay/topup`, tag: "Billing", s: "Buy a credit pack via Razorpay payment link", scope: "apikeys:manage" },
  { m: "get", p: `${W}/billing/invoices`, tag: "Billing", s: "GST invoices", scope: "apikeys:manage" },
  { m: "get", p: `${W}/billing/invoices/{id}/html`, tag: "Billing", s: "Printable GST tax invoice", scope: "apikeys:manage" },
  { m: "post", p: "/billing/razorpay-webhook", tag: "Billing", s: "Razorpay webhook receiver", public: true },
  { m: "post", p: "/billing/stripe-webhook", tag: "Billing", s: "Stripe webhook receiver", public: true },
  { m: "post", p: "/mcp", tag: "MCP", s: "Model Context Protocol endpoint (JSON-RPC 2.0, Bearer API key)" },
  // public widget API
  { m: "get", p: "/public/agents/{key}/config", tag: "Public widget", s: "Widget configuration", public: true },
  { m: "post", p: "/public/agents/{key}/session", tag: "Public widget", s: "Create a visitor session (optional signed identity)", public: true },
  { m: "post", p: "/public/agents/{key}/chat", tag: "Public widget", s: "Visitor chat (SSE)", public: true, stream: true },
  { m: "get", p: "/public/agents/{key}/conversation", tag: "Public widget", s: "Restore the visitor's latest conversation", public: true },
  { m: "get", p: "/public/agents/{key}/conversation/stream", tag: "Public widget", s: "Human replies stream (SSE)", public: true, stream: true },
  { m: "post", p: "/public/agents/{key}/confirm", tag: "Public widget", s: "Approve/deny a pending action", public: true, stream: true },
  { m: "post", p: "/public/agents/{key}/tool-result", tag: "Public widget", s: "Return a client-side action result", public: true, stream: true },
  { m: "post", p: "/public/agents/{key}/feedback", tag: "Public widget", s: "Rate a message", public: true, status: 204 },
  { m: "get", p: "/embed/{key}", tag: "Public widget", s: "Chat iframe document", public: true },
  { m: "get", p: "/widget.js", tag: "Public widget", s: "Widget loader script", public: true },
  { m: "get", p: "/embed.js", tag: "Public widget", s: "Chat app script", public: true },
  { m: "get", p: "/embed.css", tag: "Public widget", s: "Chat app styles", public: true },
  // ops
  { m: "get", p: "/healthz", tag: "Ops", s: "Liveness", public: true },
  { m: "get", p: "/readyz", tag: "Ops", s: "Readiness (database + Redis)", public: true },
  { m: "get", p: "/metrics", tag: "Ops", s: "Prometheus metrics (Bearer METRICS_TOKEN)", public: true },
  { m: "get", p: "/openapi.json", tag: "Ops", s: "This document", public: true },
];

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = { type: "string" }; const id = { type: "string", format: "uuid" }; const date = { type: "string", format: "date-time" };
export const schemas: Record<string, unknown> = {
  Error: obj({ error: obj({ code: { enum: ["validation_error", "unauthenticated", "forbidden", "not_found", "conflict", "rate_limited", "internal_error"] }, message: str, request_id: str, details: {} }, ["code", "message", "request_id"]) }, ["error"]),
  Credentials: obj({ email: { type: "string", format: "email" }, password: { type: "string", minLength: 10 }, name: str }, ["email", "password"]),
  Me: obj({ user: obj({ id, email: str, name: str, emailVerified: { type: ["string", "null"] } }, ["id", "email"]) }, ["user"]),
  Agent: obj({ id, name: str, instructions: str, config: { type: "object" }, version: { type: "integer" }, publicKey: str, createdAt: date, updatedAt: date }, ["id", "name", "version", "publicKey"]),
  AgentEnvelope: obj({ agent: { $ref: "#/components/schemas/Agent" } }, ["agent"]),
  AgentList: obj({ data: { type: "array", items: { $ref: "#/components/schemas/Agent" } }, next_cursor: { type: ["string", "null"] } }, ["data", "next_cursor"]),
  AgentCreate: obj({ name: { type: "string", minLength: 1, maxLength: 100 }, instructions: { type: "string", maxLength: 20000 } }, ["name"]),
  SourceCreate: { oneOf: [obj({ type: { const: "text" }, title: str, text: str }, ["type", "title", "text"]), obj({ type: { const: "qa" }, title: str, pairs: { type: "array" } }, ["type", "title", "pairs"]), obj({ type: { const: "url" }, url: str }, ["type", "url"]), obj({ type: { const: "crawl" }, url: str, maxPages: { type: "integer" }, maxDepth: { type: "integer" } }, ["type", "url"])] },
  ChatRequest: obj({ message: { type: "string", minLength: 1, maxLength: 8000 }, conversation_id: id, contact_id: id, stream: { type: "boolean" }, draft_config: { type: "object" }, metadata: { type: "object" } }, ["message"]),
  ChatResponse: obj({ conversation_id: id, message: obj({ id: { type: ["string", "null"] }, content: str }, ["content"]), citations: { type: "array", items: obj({ index: { type: "integer" }, source_id: id, title: str, url: { type: ["string", "null"] }, snippet: str }, ["index", "title"]) }, tool_calls: { type: "array" }, handoff: { type: ["string", "null"] }, finish_reason: str, usage: obj({ inputTokens: { type: "integer" }, outputTokens: { type: "integer" }, credits: { type: "number" } }), credits_warning: { type: "boolean" } }, ["conversation_id", "message", "finish_reason", "usage"]),
  Conversation: obj({ id, agentId: id, contactId: { type: ["string", "null"] }, channel: str, status: { enum: ["open", "handoff", "closed"] }, title: { type: ["string", "null"] }, createdAt: date, updatedAt: date }, ["id", "channel", "status"]),
  ConversationList: obj({ data: { type: "array", items: { $ref: "#/components/schemas/Conversation" } }, next_cursor: { type: ["string", "null"] } }, ["data", "next_cursor"]),
  Usage: obj({ month: obj({ credits: { type: "number" }, input_tokens: { type: "integer" }, output_tokens: { type: "integer" }, turns: { type: "integer" } }, ["credits", "turns"]), plan: { enum: ["free", "standard", "pro", "enterprise"] } }, ["month", "plan"]),
};

export function buildOpenApi(publicUrl = "https://api.example.com") {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const o of ops) {
    const params = [...[...o.p.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1]!, in: "path", required: true, schema: str })), ...(o.q ?? []).map((n) => ({ name: n, in: "query", required: false, schema: str }))];
    const status = String(o.status ?? 200);
    const content = o.stream ? { "text/event-stream": { schema: str }, "application/json": o.res ? { schema: { $ref: `#/components/schemas/${o.res}` } } : { schema: { type: "object" } } } : status === "204" ? undefined : { "application/json": { schema: o.res ? { $ref: `#/components/schemas/${o.res}` } : { type: "object" } } };
    (paths[o.p] ??= {})[o.m] = {
      tags: [o.tag], summary: o.s, operationId: `${o.m}_${o.p.replace(/[{}]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
      ...(params.length ? { parameters: params } : {}),
      ...(o.req ? { requestBody: { required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${o.req}` } } } } } : o.m === "post" || o.m === "patch" ? { requestBody: { required: false, content: { "application/json": { schema: { type: "object" } } } } } : {}),
      responses: { [status]: { description: "Success", ...(content ? { content } : {}) }, default: { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
      ...(o.public ? { security: [] } : { security: [{ bearerAuth: [] }, { cookieAuth: [] }] }),
      ...(o.scope ? { "x-required-scope": o.scope } : {}),
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Convoro API", version: "2.0.0", description: "Multi-tenant AI agent platform. Authenticate with `Authorization: Bearer <api key>` (scoped) or a session cookie. POST requests accept an `Idempotency-Key` header (24h replay). Errors are `{error:{code,message,request_id}}`. Rate limits are returned in `X-RateLimit-*` headers." },
    servers: [{ url: publicUrl }],
    paths,
    components: { schemas, securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "API key (ab_live_…)" }, cookieAuth: { type: "apiKey", in: "cookie", name: "ab_session" } } },
  };
}

/** Normalizes Hono ":param" paths to OpenAPI "{param}" for sync checks. */
export const honoToOpenApi = (p: string) => p.replace(/:(\w+)/g, "{$1}");
export const documentedOperations = () => ops.map((o) => `${o.m.toUpperCase()} ${o.p}`);

export function registerOpenApiRoutes(app: Hono<Env>, publicUrl: () => string) {
  app.get("/openapi.json", (c) => c.json(buildOpenApi(publicUrl())));
}
