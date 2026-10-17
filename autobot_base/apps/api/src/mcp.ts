import type { Hono } from "hono";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { scopesAllow, type Permission } from "@agentbase/core";
import { runTurn } from "@agentbase/ai";
import { retrieve } from "@agentbase/ingest";
import { schema, withTenant } from "@agentbase/db";
import { runtimeOf, type Deps } from "./deps.js";
import { authenticate } from "./auth.js";
import { collectTurn } from "./chat.js";
import type { Env } from "./http.js";

interface Tool { name: string; description: string; scope: Permission; inputSchema: object; run(a: any, ws: string): Promise<unknown> } // eslint-disable-line @typescript-eslint/no-explicit-any
const rpcErr = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const uuid = z.string().uuid();

/**
 * Minimal MCP server (JSON-RPC 2.0 over HTTP POST /mcp): initialize, ping, tools/list, tools/call.
 * Authentication is a scoped Bearer API key; the MCP OAuth authorization flow is NOT implemented.
 */
export function registerMcpRoutes(app: Hono<Env>, deps: Deps) {
  const tools: Tool[] = [
    { name: "list_agents", description: "List the agents in this workspace.", scope: "agents:read", inputSchema: { type: "object", properties: {} },
      run: async (_a, ws) => withTenant(deps.db, { workspaceId: ws }, (tx) => tx.select({ id: schema.agents.id, name: schema.agents.name }).from(schema.agents).orderBy(schema.agents.name).limit(100)) },
    { name: "chat", description: "Send a message to an agent and get its answer with citations.", scope: "chat:write",
      inputSchema: { type: "object", properties: { agent_id: { type: "string", format: "uuid" }, message: { type: "string", maxLength: 8000 }, conversation_id: { type: "string", format: "uuid" } }, required: ["agent_id", "message"] },
      run: async (a, ws) => { const x = z.object({ agent_id: uuid, message: z.string().min(1).max(8000), conversation_id: uuid.optional() }).parse(a); const r = await collectTurn(runTurn(runtimeOf(deps), { workspaceId: ws, agentId: x.agent_id, message: x.message, conversationId: x.conversation_id, channel: "mcp" })); if (r.error) throw new Error(r.error.message); return { answer: r.message.content, citations: r.citations, conversation_id: r.conversation_id, handoff: r.handoff }; } },
    { name: "search_knowledge", description: "Search an agent's knowledge base (hybrid retrieval).", scope: "agents:read",
      inputSchema: { type: "object", properties: { agent_id: { type: "string", format: "uuid" }, query: { type: "string", maxLength: 1000 }, k: { type: "integer", minimum: 1, maximum: 10 } }, required: ["agent_id", "query"] },
      run: async (a, ws) => { const x = z.object({ agent_id: uuid, query: z.string().min(1).max(1000), k: z.number().int().min(1).max(10).default(5) }).parse(a); const r = await retrieve(deps.db, deps.embedder, { workspaceId: ws, agentId: x.agent_id, query: x.query, k: x.k }); return { no_match: r.noMatch, passages: r.chunks.map((c) => ({ source: c.sourceTitle, text: c.content.slice(0, 800), score: c.score })) }; } },
    { name: "list_conversations", description: "List recent conversations.", scope: "conversations:read",
      inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50 }, status: { type: "string", enum: ["open", "handoff", "closed"] } } },
      run: async (a, ws) => { const x = z.object({ limit: z.number().int().min(1).max(50).default(20), status: z.enum(["open", "handoff", "closed"]).optional() }).parse(a ?? {}); return withTenant(deps.db, { workspaceId: ws }, (tx) => tx.select({ id: schema.conversations.id, channel: schema.conversations.channel, status: schema.conversations.status, title: schema.conversations.title, updatedAt: schema.conversations.updatedAt }).from(schema.conversations).where(sql`channel <> 'eval' ${x.status ? sql`AND status = ${x.status}` : sql``}`).orderBy(desc(schema.conversations.updatedAt)).limit(x.limit)); } },
    { name: "get_conversation", description: "Get a conversation's messages.", scope: "conversations:read", inputSchema: { type: "object", properties: { conversation_id: { type: "string", format: "uuid" } }, required: ["conversation_id"] },
      run: async (a, ws) => { const x = z.object({ conversation_id: uuid }).parse(a); return withTenant(deps.db, { workspaceId: ws }, (tx) => tx.select({ role: schema.messages.role, content: schema.messages.content, createdAt: schema.messages.createdAt }).from(schema.messages).where(eq(schema.messages.conversationId, x.conversation_id)).orderBy(schema.messages.createdAt).limit(200)); } },
    { name: "list_leads", description: "List captured leads.", scope: "conversations:read", inputSchema: { type: "object", properties: {} },
      run: async (_a, ws) => withTenant(deps.db, { workspaceId: ws }, (tx) => tx.select({ id: schema.leads.id, email: schema.leads.email, name: schema.leads.name, createdAt: schema.leads.createdAt }).from(schema.leads).orderBy(desc(schema.leads.createdAt)).limit(100)) },
  ];

  app.post("/mcp", authenticate(deps), async (c) => {
    const p = c.get("principal");
    if (!p || p.type !== "apikey") return c.json(rpcErr(null, -32001, "Authentication required: send a Bearer API key"), 401);
    let msg: { jsonrpc?: string; id?: unknown; method?: string; params?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { msg = await c.req.json(); } catch { return c.json(rpcErr(null, -32700, "Parse error"), 400); }
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return c.json(rpcErr(msg.id, -32600, "Invalid request"), 400);
    if (msg.id === undefined) return c.body(null, 202); // notification
    const allowed = tools.filter((t) => scopesAllow(p.scopes, t.scope));
    switch (msg.method) {
      case "initialize": return c.json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "agentbase", version: "0.1.0" } } });
      case "ping": return c.json({ jsonrpc: "2.0", id: msg.id, result: {} });
      case "tools/list": return c.json({ jsonrpc: "2.0", id: msg.id, result: { tools: allowed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
      case "tools/call": {
        const t = allowed.find((x) => x.name === msg.params?.name);
        if (!t) return c.json(rpcErr(msg.id, -32602, "Unknown tool or insufficient scope"));
        try { const out = await t.run(msg.params.arguments ?? {}, p.workspaceId); return c.json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(out) }], isError: false } }); }
        catch (e) { return c.json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: (e as Error).message.slice(0, 500) }], isError: true } }); }
      }
      default: return c.json(rpcErr(msg.id, -32601, "Method not found"));
    }
  });
}
