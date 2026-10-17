import { sql } from "drizzle-orm";
import type { AgentConfig } from "@agentbase/core";
import { withTenant, type Db } from "@agentbase/db";
import { emitEvent } from "./webhooks.js";

export const HUMAN_REQUEST = /\b(human|real person|actual person|representative|live agent|customer service|speak (to|with) (a |an )?(person|someone|human|agent)|talk (to|with) (a |an )?(person|someone|human|agent)|connect me (to|with) (a |an )?(person|human|agent|someone))\b/i;

const NEGATIVE = ["angry", "furious", "terrible", "awful", "worst", "useless", "scam", "fraud", "unacceptable", "ridiculous", "hate", "disgusting", "pathetic", "incompetent", "lawsuit", "sue", "cancel everything", "never again", "rip off", "ripoff", "waste of"];
/** Lexicon heuristic (NOT an ML sentiment model). Score >= 2 counts as strongly negative. */
export function negativeSentiment(text: string): number {
  const low = text.toLowerCase(); let score = 0;
  for (const w of NEGATIVE) if (low.includes(w)) score++;
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) score++;
  if (/!{3,}/.test(text)) score++;
  return score;
}

export type EscalationTrigger = "user_request" | "keyword" | "sentiment";
export function detectEscalation(cfg: AgentConfig["handoff"], message: string): { trigger: EscalationTrigger; reason: string } | null {
  if (cfg.onUserRequest && HUMAN_REQUEST.test(message)) return { trigger: "user_request", reason: "User asked for a human" };
  const kw = cfg.keywords.find((k) => message.toLowerCase().includes(k.toLowerCase()));
  if (kw) return { trigger: "keyword", reason: `Keyword: ${kw}` };
  if (cfg.onNegativeSentiment && negativeSentiment(message) >= 2) return { trigger: "sentiment", reason: "Strongly negative sentiment" };
  return null;
}

export interface EscalateCtx { workspaceId: string; agentId: string; conversationId: string }
export interface EscalateResult { ticketId: string; created: boolean }

/** Flips the conversation to human ownership and opens (or re-opens) its ticket with an SLA deadline. Idempotent. */
export async function escalateConversation(db: Db, ctx: EscalateCtx, reason: string, slaMinutes = 15, priority: "low" | "normal" | "high" | "urgent" = "normal"): Promise<EscalateResult> {
  return withTenant(db, { workspaceId: ctx.workspaceId }, async (tx) => {
    await tx.execute(sql`UPDATE conversations SET status = 'handoff', updated_at = now() WHERE id = ${ctx.conversationId}::uuid`);
    const existing = (await tx.execute(sql`SELECT id, status FROM tickets WHERE conversation_id = ${ctx.conversationId}::uuid`)) as unknown as { id: string; status: string }[];
    if (existing[0]) {
      if (existing[0].status === "resolved") await tx.execute(sql`UPDATE tickets SET status = 'open', resolved_at = NULL, reason = ${reason}, sla_due_at = now() + make_interval(mins => ${slaMinutes}), first_response_at = NULL, updated_at = now() WHERE id = ${existing[0].id}::uuid`);
      return { ticketId: existing[0].id, created: false };
    }
    const r = (await tx.execute(sql`INSERT INTO tickets (workspace_id, conversation_id, agent_id, reason, priority, sla_due_at)
      VALUES (${ctx.workspaceId}::uuid, ${ctx.conversationId}::uuid, ${ctx.agentId}::uuid, ${reason}, ${priority}, now() + make_interval(mins => ${slaMinutes})) RETURNING id`)) as unknown as { id: string }[];
    return { ticketId: r[0]!.id, created: true };
  }).then(async (res) => {
    if (res.created) await emitEvent(db, ctx.workspaceId, "handoff.requested", { conversation_id: ctx.conversationId, ticket_id: res.ticketId, reason }).catch(() => {});
    return res;
  });
}
