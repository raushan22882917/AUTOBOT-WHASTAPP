import { synonymsOf, tokenize } from "@agentbase/ingest";
import type { LlmEvent, LlmProvider, LlmRequest } from "./types.js";

const approxTokens = (s: string) => Math.ceil(s.length / 4);

/**
 * Deterministic "demo" model so the product works with zero API keys and tests are reproducible.
 * It is EXTRACTIVE: it answers by quoting the best-matching sentences from the supplied context blocks
 * and cites them as [n]. It also triggers escalate_to_human / collect_lead tools on obvious intents.
 * It is not a language model and is never presented as one.
 */
export const demoProvider: LlmProvider = {
  name: "demo",
  async *stream(req: LlmRequest): AsyncGenerator<LlmEvent> {
    const last = req.messages.at(-1);
    const inTok = approxTokens(req.system) + req.messages.reduce((n, m) => n + approxTokens(m.content), 0);
    const emit = async function* (text: string): AsyncGenerator<LlmEvent> {
      for (const w of text.match(/\S+\s*/g) ?? []) yield { type: "text-delta", text: w };
      yield { type: "usage", inputTokens: inTok, outputTokens: approxTokens(text) };
      yield { type: "finish", reason: "stop" };
    };
    const has = (n: string) => req.tools?.some((t) => t.name === n);

    if (last?.role === "tool") { // tool result round-trip
      let msg = "Done.";
      try { const r = JSON.parse(last.content) as { message?: string; ok?: boolean; error?: string }; msg = r.ok === false ? `That didn't work: ${r.error ?? "unknown error"}.` : r.message ?? "Done."; } catch { /* plain text */ }
      yield* emit(msg); return;
    }
    const q = last?.content ?? "";
    if (has("escalate_to_human") && /\b(human|real person|representative|live agent|speak to (a )?(person|someone)|talk to (a )?(person|someone))\b/i.test(q)) {
      yield { type: "tool-call", call: { id: "demo-esc", name: "escalate_to_human", args: { reason: "User asked for a human" } } };
      yield { type: "usage", inputTokens: inTok, outputTokens: 12 }; yield { type: "finish", reason: "tool_use" }; return;
    }
    const email = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(q)?.[0];
    if (has("collect_lead") && email && /\b(contact|reach|call|email|follow up|quote|demo)\b/i.test(q)) {
      yield { type: "tool-call", call: { id: "demo-lead", name: "collect_lead", args: { email } } };
      yield { type: "usage", inputTokens: inTok, outputTokens: 12 }; yield { type: "finish", reason: "tool_use" }; return;
    }

    const blocks = [...req.system.matchAll(/<source id="(\d+)"[^>]*>\n?([\s\S]*?)<\/source>/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
    const base = tokenize(q); const qt = new Set(base.flatMap((t) => [...synonymsOf(t)]));
    const scored: { id: string; s: string; score: number }[] = [];
    for (const b of blocks) for (const s of b.text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x.length > 15)) {
      const st = tokenize(s); const hit = st.filter((t) => qt.has(t)).length;
      if (hit) scored.push({ id: b.id, s, score: hit / Math.sqrt(st.length + 1) });
    }
    scored.sort((a, b) => b.score - a.score);
    const picks = scored.slice(0, 2);
    if (!picks.length) { yield* emit("I couldn't find that in my knowledge base."); return; }
    yield* emit(picks.map((p) => `${p.s} [${p.id}]`).join(" "));
  },
};
