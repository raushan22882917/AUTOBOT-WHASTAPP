import { and, desc, eq, sql } from "drizzle-orm";
import { AgentConfig, CREDITS_PER_TURN, MODELS, PLAN_LIMITS, type Plan } from "@agentbase/core";
import { schema, withTenant, type Db } from "@agentbase/db";
import { retrieve, type Embedder, type Retrieved } from "@agentbase/ingest";
import { buildSystemPrompt, rewriteQuery } from "./prompt.js";
import type { ProviderRegistry } from "./registry.js";
import type { ChatMessage, ToolCall, ToolDef } from "./types.js";

export type ToolOutcome =
  | { kind: "result"; result: unknown }
  | { kind: "confirmation"; confirmationId: string; summary: string }
  | { kind: "client"; action: { name: string; args: Record<string, unknown> } }
  | { kind: "handoff"; reason: string; result?: unknown };

export interface ToolContext { workspaceId: string; agentId: string; conversationId: string; contactId: string | null; channel: string; userMessage: string }
export interface ToolRuntime {
  list(c: { workspaceId: string; agentId: string }): Promise<ToolDef[]>;
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome>;
}
export const noTools: ToolRuntime = { async list() { return []; }, async execute(call) { return { kind: "result", result: { ok: false, error: `Unknown tool ${call.name}` } }; } };

export interface RuntimeDeps { db: Db; embedder: Embedder; providers: ProviderRegistry; tools?: ToolRuntime; onEvent?: (e: TurnEvent, c: { workspaceId: string; conversationId: string }) => void }

export interface RunInput {
  workspaceId: string; agentId: string; message: string; channel?: string; conversationId?: string | null; contactId?: string | null; visitorId?: string | null;
  /** Draft config merged over the published config (Playground "test before publishing"). */
  configOverride?: Record<string, unknown>; signal?: AbortSignal; metadata?: Record<string, unknown>;
}

export interface Citation { index: number; sourceId: string; title: string; url?: string; snippet: string }
export type TurnEvent =
  | { type: "conversation"; conversationId: string; userMessageId: string }
  | { type: "text-delta"; text: string }
  | { type: "tool-call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool-result"; id: string; name: string; result: unknown }
  | { type: "citation" } & Citation
  | { type: "handoff"; reason: string }
  | { type: "confirmation-required"; confirmationId: string; summary: string; toolCallId: string }
  | { type: "client-action"; toolCallId: string; name: string; args: Record<string, unknown> }
  | { type: "finish"; messageId: string | null; reason: string; noMatch?: boolean; usage: { inputTokens: number; outputTokens: number; credits: number }; creditsWarning?: boolean }
  | { type: "error"; code: string; message: string };

const MAX_TOOL_STEPS = 5;
const HISTORY = 12;

export async function loadAgentConfig(db: Db, workspaceId: string, agentId: string, override?: Record<string, unknown>) {
  const [a] = await withTenant(db, { workspaceId }, (tx) => tx.select().from(schema.agents).where(eq(schema.agents.id, agentId)));
  if (!a) return null;
  const merged = { instructions: a.instructions, ...(a.config as object), ...(override ?? {}) };
  return { agent: a, config: AgentConfig.parse(merged) };
}

export async function monthCredits(db: Db, workspaceId: string): Promise<{ used: number; limit: number }> {
  return withTenant(db, { workspaceId }, async (tx) => {
    const [w] = await tx.select({ plan: schema.workspaces.plan }).from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId));
    const [u] = await tx.select({ n: sql<string>`coalesce(sum(credits), 0)` }).from(schema.usageEvents).where(sql`created_at >= date_trunc('month', now())`);
    return { used: Number(u?.n ?? 0), limit: PLAN_LIMITS[(w?.plan ?? "free") as Plan].credits };
  });
}

export async function* runTurn(deps: RuntimeDeps, input: RunInput): AsyncGenerator<TurnEvent> {
  const { db } = deps; const ws = input.workspaceId; const started = Date.now();
  const tools = deps.tools ?? noTools;
  const loaded = await loadAgentConfig(db, ws, input.agentId, input.configOverride);
  if (!loaded) { yield { type: "error", code: "not_found", message: "Agent not found" }; return; }
  const { agent, config } = loaded;

  // ---- conversation + user message
  let convId = input.conversationId ?? null; let status = "open";
  if (convId) {
    const [c] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.conversations).where(and(eq(schema.conversations.id, convId!), eq(schema.conversations.agentId, agent.id))));
    if (!c) { yield { type: "error", code: "not_found", message: "Conversation not found" }; return; }
    status = c.status;
  } else {
    const [c] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.conversations).values({ workspaceId: ws, agentId: agent.id, contactId: input.contactId ?? null, visitorId: input.visitorId ?? null, channel: input.channel ?? "api", title: input.message.slice(0, 80), metadata: input.metadata ?? {} }).returning());
    convId = c!.id;
  }
  const conversationId = convId;
  const [um] = await withTenant(db, { workspaceId: ws }, async (tx) => {
    await tx.update(schema.conversations).set({ updatedAt: new Date(), ...(status === "closed" ? { status: "open", endedAt: null } : {}) }).where(eq(schema.conversations.id, conversationId));
    return tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "user", content: input.message }).returning({ id: schema.messages.id });
  });
  const emit = (e: TurnEvent) => { deps.onEvent?.(e, { workspaceId: ws, conversationId }); return e; };
  yield emit({ type: "conversation", conversationId, userMessageId: um!.id });

  const zero = { inputTokens: 0, outputTokens: 0, credits: 0 };
  if (status === "handoff") { // a human owns this conversation: the agent stays quiet
    yield emit({ type: "finish", messageId: null, reason: "handoff_pending", usage: zero });
    return;
  }

  // ---- credits (hard stop, soft warning at 80%)
  const model = MODELS[config.model as keyof typeof MODELS];
  const tier = model?.tier ?? "standard";
  const cost = CREDITS_PER_TURN[tier];
  const credits = await monthCredits(db, ws);
  if (credits.used + cost > credits.limit) {
    yield emit({ type: "error", code: "credits_exhausted", message: "This workspace has used all of its message credits for the month." });
    return;
  }

  // ---- retrieval
  const history = await withTenant(db, { workspaceId: ws }, (tx) =>
    tx.select({ role: schema.messages.role, content: schema.messages.content, parts: schema.messages.parts, id: schema.messages.id }).from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId)).orderBy(desc(schema.messages.createdAt), desc(schema.messages.id)).limit(HISTORY + 1));
  const prior = history.filter((m) => m.id !== um!.id).reverse();
  const query = rewriteQuery(prior, input.message);
  const rt = await retrieve(db, deps.embedder, { workspaceId: ws, agentId: agent.id, query, minSimilarity: config.minSimilarity });

  // ---- escalation hooks / no-match fallback
  if (rt.noMatch) {
    const text = config.fallbackMessage;
    yield emit({ type: "text-delta", text });
    const [am] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: text, parts: { noMatch: true }, latencyMs: Date.now() - started }).returning({ id: schema.messages.id }));
    if (config.handoff.onNoMatch) yield emit({ type: "handoff", reason: "no_match" });
    yield emit({ type: "finish", messageId: am!.id, reason: "no_match", noMatch: true, usage: zero });
    return;
  }

  // ---- model call(s) with tool loop
  const toolDefs = await tools.list({ workspaceId: ws, agentId: agent.id });
  const system = buildSystemPrompt({ agentName: agent.name, config, chunks: rt.chunks, hasTools: toolDefs.length > 0 });
  const msgs: ChatMessage[] = prior.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content } as ChatMessage)).filter((m) => m.content);
  msgs.push({ role: "user", content: input.message });

  let text = ""; let inTok = 0; let outTok = 0; let reason = "stop"; let usedModel = config.model;
  const toolTrace: { id: string; name: string; args: unknown; result?: unknown }[] = [];

  for (let step = 0; step < MAX_TOOL_STEPS; step++) {
    const chain = [config.model, ...(config.fallbackModel ? [config.fallbackModel] : [])];
    let pendingCalls: ToolCall[] = []; let produced = false; let lastErr: unknown = null;
    for (const m of chain) {
      const provider = deps.providers.forModel(m);
      if (!provider) { lastErr = new Error(`Model ${m} is not configured`); continue; }
      usedModel = m; pendingCalls = [];
      try {
        for await (const ev of provider.stream({ model: m, system, messages: msgs, tools: toolDefs, temperature: config.temperature, maxTokens: config.maxResponseTokens, signal: input.signal })) {
          produced = true;
          if (ev.type === "text-delta") { text += ev.text; yield emit({ type: "text-delta", text: ev.text }); }
          else if (ev.type === "tool-call") pendingCalls.push(ev.call);
          else if (ev.type === "usage") { inTok += ev.inputTokens; outTok += ev.outputTokens; }
          else if (ev.type === "finish") reason = ev.reason;
        }
        lastErr = null; break;
      } catch (e) {
        lastErr = e;
        if (produced) break; // never fall back after partial output
      }
    }
    if (lastErr) {
      yield emit({ type: "error", code: "model_error", message: lastErr instanceof Error ? lastErr.message.slice(0, 200) : "Model request failed" });
      return;
    }
    if (!pendingCalls.length) break;

    msgs.push({ role: "assistant", content: "", toolCalls: pendingCalls });
    let stop = false;
    for (const call of pendingCalls) {
      yield emit({ type: "tool-call", id: call.id, name: call.name, args: call.args });
      const outcome = await tools.execute(call, { workspaceId: ws, agentId: agent.id, conversationId, contactId: input.contactId ?? null, channel: input.channel ?? "api", userMessage: input.message });
      if (outcome.kind === "confirmation") { toolTrace.push({ id: call.id, name: call.name, args: call.args }); yield emit({ type: "confirmation-required", confirmationId: outcome.confirmationId, summary: outcome.summary, toolCallId: call.id }); text ||= outcome.summary; reason = "confirmation_required"; stop = true; break; }
      if (outcome.kind === "client") { toolTrace.push({ id: call.id, name: call.name, args: call.args }); yield emit({ type: "client-action", toolCallId: call.id, name: outcome.action.name, args: outcome.action.args }); reason = "client_action"; stop = true; break; }
      const result = outcome.kind === "handoff" ? { ok: true, message: "I've asked a team member to join this conversation.", ...(outcome.result as object | undefined) } : outcome.result;
      toolTrace.push({ id: call.id, name: call.name, args: call.args, result });
      yield emit({ type: "tool-result", id: call.id, name: call.name, result });
      if (outcome.kind === "handoff") yield emit({ type: "handoff", reason: outcome.reason });
      msgs.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify(result) });
    }
    if (stop) break;
  }

  // ---- citations: only passages the model actually referenced as [n]
  const cited = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].filter((n) => n >= 1 && n <= rt.chunks.length).sort((a, b) => a - b);
  const citations: Citation[] = cited.map((n) => { const c = rt.chunks[n - 1] as Retrieved; return { index: n, sourceId: c.sourceId, title: c.sourceTitle, url: (c.metadata as { url?: string }).url || undefined, snippet: c.content.slice(0, 240) }; });
  for (const c of citations) yield emit({ type: "citation", ...c });

  const spent = CREDITS_PER_TURN[(MODELS[usedModel as keyof typeof MODELS]?.tier ?? tier)];
  const latency = Date.now() - started;
  const am = await withTenant(db, { workspaceId: ws }, async (tx) => {
    const [row] = await tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: text, parts: { citations, toolCalls: toolTrace, retrieved: rt.chunks.map((c, i) => ({ index: i + 1, id: c.id, score: c.score, similarity: c.similarity })) }, model: usedModel, inputTokens: inTok, outputTokens: outTok, latencyMs: latency }).returning({ id: schema.messages.id });
    await tx.insert(schema.usageEvents).values({ workspaceId: ws, agentId: agent.id, conversationId, kind: "chat", model: usedModel, inputTokens: inTok, outputTokens: outTok, credits: String(spent), latencyMs: latency });
    return row!;
  });
  yield emit({ type: "finish", messageId: am.id, reason, usage: { inputTokens: inTok, outputTokens: outTok, credits: spent }, creditsWarning: credits.used + spent >= credits.limit * 0.8 });
}
