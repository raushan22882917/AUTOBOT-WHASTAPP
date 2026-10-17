import type { Hono } from "hono";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, randomToken } from "@agentbase/core";
import { tokenize } from "@agentbase/ingest";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { audit, authorize, requireUser, workspaceScope } from "./auth.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

const uuid = z.string().uuid();

export function registerInsightRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps);
  const W = "/v1/workspaces/:wid";

  // ---- embed info + identity verification secret
  app.get(`${W}/agents/:aid/embed`, ws, async (c) => {
    authorize(c, "agents:read");
    const aid = parseWith(uuid, c.req.param("aid"));
    const [a] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ key: schema.agents.publicKey }).from(schema.agents).where(eq(schema.agents.id, aid)));
    if (!a) throw new AppError("not_found", "Agent not found");
    const base = deps.config.publicUrl;
    return c.json({ public_key: a.key, embed_url: `${base}/embed/${a.key}`, snippet: `<script src="${base}/widget.js" data-agent="${a.key}" async></script>` });
  });
  app.get(`${W}/agents/:aid/identity-secret`, ws, async (c) => {
    authorize(c, "agents:write"); authorize(c, "apikeys:manage"); // owners/admins only
    requireUser(c);
    const aid = parseWith(uuid, c.req.param("aid"));
    const [a] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ s: schema.agents.identitySecret }).from(schema.agents).where(eq(schema.agents.id, aid)));
    if (!a) throw new AppError("not_found", "Agent not found");
    return c.json({ identity_secret: a.s });
  });
  app.post(`${W}/agents/:aid/identity-secret/rotate`, ws, async (c) => {
    authorize(c, "agents:write"); authorize(c, "apikeys:manage");
    const p = requireUser(c); const wid = c.get("ws")!.id;
    const aid = parseWith(uuid, c.req.param("aid")); const secret = randomToken(32);
    const r = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.agents).set({ identitySecret: secret }).where(eq(schema.agents.id, aid)).returning({ id: schema.agents.id }));
    if (!r[0]) throw new AppError("not_found", "Agent not found");
    await audit(deps, wid, p, "agent.identity_secret_rotated", aid, {}, clientIp(c));
    return c.json({ identity_secret: secret });
  });

  // ---- analytics
  const range = (c: { req: { query: (k: string) => string | undefined } }) => {
    const to = c.req.query("to") ? new Date(c.req.query("to")!) : new Date();
    const from = c.req.query("from") ? new Date(c.req.query("from")!) : new Date(to.getTime() - 30 * 86400_000);
    if (Number.isNaN(+from) || Number.isNaN(+to)) throw new AppError("validation_error", "Invalid date range");
    return { from, to };
  };

  async function overview(wid: string, fromD: Date, toD: Date, agentId?: string) {
    const from = sql`${fromD.toISOString()}::timestamptz`; const to = sql`${toD.toISOString()}::timestamptz`;
    return withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const af = agentId ? sql`AND agent_id = ${agentId}::uuid` : sql``;
      const rows = async (q: ReturnType<typeof sql>) => (await tx.execute(q)) as unknown as Record<string, unknown>[];
      const [t] = await rows(sql`SELECT count(*)::int AS conversations, count(*) FILTER (WHERE status = 'handoff')::int AS handoffs, count(*) FILTER (WHERE status = 'closed')::int AS closed FROM conversations WHERE channel <> 'eval' AND created_at BETWEEN ${from} AND ${to} ${af}`);
      const [m] = await rows(sql`SELECT count(*) FILTER (WHERE m.role = 'user')::int AS user_messages, count(*) FILTER (WHERE m.role = 'assistant')::int AS answers, coalesce(sum(m.input_tokens),0)::int AS input_tokens, coalesce(sum(m.output_tokens),0)::int AS output_tokens,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY m.latency_ms) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY m.latency_ms) AS p95
          FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.channel <> 'eval' AND m.created_at BETWEEN ${from} AND ${to} ${agentId ? sql`AND c.agent_id = ${agentId}::uuid` : sql``}`);
      const [f] = await rows(sql`SELECT count(*)::int AS rated, count(*) FILTER (WHERE rating = 1)::int AS positive, count(*) FILTER (WHERE rating = -1)::int AS negative FROM feedback f JOIN conversations c ON c.id = f.conversation_id WHERE f.created_at BETWEEN ${from} AND ${to} ${agentId ? sql`AND c.agent_id = ${agentId}::uuid` : sql``}`);
      const [u] = await rows(sql`SELECT coalesce(sum(credits),0) AS credits FROM usage_events WHERE kind = 'chat' AND created_at BETWEEN ${from} AND ${to} ${af}`);
      const byChannel = await rows(sql`SELECT channel, count(*)::int AS conversations FROM conversations WHERE channel <> 'eval' AND created_at BETWEEN ${from} AND ${to} ${af} GROUP BY channel ORDER BY 2 DESC`);
      const daily = await rows(sql`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS conversations FROM conversations WHERE channel <> 'eval' AND created_at BETWEEN ${from} AND ${to} ${af} GROUP BY 1 ORDER BY 1`);
      const userMsgs = await rows(sql`SELECT m.content FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role = 'user' AND c.channel <> 'eval' AND m.created_at BETWEEN ${from} AND ${to} ${agentId ? sql`AND c.agent_id = ${agentId}::uuid` : sql``} ORDER BY m.created_at DESC LIMIT 2000`);
      const unanswered = await rows(sql`SELECT lower(u.content) AS question, count(*)::int AS count, max(u.created_at) AS last_asked
          FROM messages a JOIN conversations c ON c.id = a.conversation_id
          JOIN LATERAL (SELECT content, created_at FROM messages WHERE conversation_id = a.conversation_id AND role = 'user' AND created_at <= a.created_at ORDER BY created_at DESC LIMIT 1) u ON true
         WHERE a.role = 'assistant' AND a.parts->>'noMatch' = 'true' AND c.channel <> 'eval' AND a.created_at BETWEEN ${from} AND ${to} ${agentId ? sql`AND c.agent_id = ${agentId}::uuid` : sql``}
         GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 25`);
      const counts = new Map<string, number>();
      for (const r of userMsgs) for (const w of new Set(tokenize(String(r.content)))) if (w.length > 2) counts.set(w, (counts.get(w) ?? 0) + 1);
      const conv = Number(t!.conversations) || 0;
      return {
        range: { from: fromD, to: toD },
        conversations: conv, user_messages: m!.user_messages, answers: m!.answers,
        handoff_rate: conv ? Number(t!.handoffs) / conv : 0,
        resolution_rate: conv ? 1 - Number(t!.handoffs) / conv : 0,
        csat: Number(f!.rated) ? Number(f!.positive) / Number(f!.rated) : null, feedback: { rated: f!.rated, positive: f!.positive, negative: f!.negative },
        credits: Number(u!.credits), tokens: { input: m!.input_tokens, output: m!.output_tokens },
        latency_ms: { p50: m!.p50 == null ? null : Math.round(Number(m!.p50)), p95: m!.p95 == null ? null : Math.round(Number(m!.p95)) },
        by_channel: byChannel, daily, unanswered,
        // Keyword frequency, NOT semantic clustering.
        top_topics: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([topic, count]) => ({ topic, count })),
      };
    });
  }

  app.get(`${W}/analytics`, ws, async (c) => {
    authorize(c, "conversations:read");
    const { from, to } = range(c);
    const agent = c.req.query("agent_id");
    const o = await overview(c.get("ws")!.id, from, to, agent ? parseWith(uuid, agent) : undefined);
    if (c.req.query("format") === "csv") {
      const csv = ["day,conversations", ...o.daily.map((d) => `${d.day},${d.conversations}`)].join("\n");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="analytics.csv"' } });
    }
    return c.json(o);
  });

  // ---- improve loop: turn an unanswered question into a Q&A source
  app.post(`${W}/agents/:aid/improve`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id; const aid = parseWith(uuid, c.req.param("aid"));
    const b = await parseBody(c, z.object({ question: z.string().trim().min(1).max(1000), answer: z.string().trim().min(1).max(10000) }));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [a] = await tx.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.id, aid));
      if (!a) return [];
      return tx.insert(schema.sources).values({ workspaceId: wid, agentId: aid, type: "qa", title: `Improvement: ${b.question.slice(0, 80)}`, config: { pairs: [{ q: b.question, a: b.answer }] } }).returning({ id: schema.sources.id });
    });
    if (!row) throw new AppError("not_found", "Agent not found");
    await deps.jobs.enqueue("ingest", { workspaceId: wid, sourceId: row.id });
    await audit(deps, wid, c.get("principal"), "source.created", row.id, { type: "qa", via: "improve" }, clientIp(c));
    return c.json({ source_id: row.id, next: "Once the source is ready, re-ask the question in the Playground to re-test." }, 202);
  });
}
