"use client";
import { useRef, useState, type FormEvent } from "react";
import { api, sse, type Agent, type Workspace } from "./api";
import { Err, Panel, Pill, useAsync } from "./ui";

interface Turn { role: "user" | "assistant"; text: string; citations?: { index: number; title: string; url?: string; snippet: string }[]; tools?: { name: string; args: unknown; result?: unknown }[]; usage?: { inputTokens: number; outputTokens: number; credits: number }; reason?: string; handoff?: string; ui?: unknown; confirm?: { id: string; summary: string }; clientAction?: { toolCallId: string; name: string } }

function Column({ ws, agent, model, label, draftInstructions, send, registerSend }: { ws: Workspace; agent: Agent; model: string; label: string; draftInstructions: string; send: string | null; registerSend: (fn: (m: string) => Promise<void>) => void }) {
  const [turns, setTurns] = useState<Turn[]>([]); const [conv, setConv] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null); void send;
  const base = `/workspaces/${ws.id}`;

  const run = async (path: string, body: object, userText?: string) => {
    setBusy(true); setErr(null);
    const cur: Turn = { role: "assistant", text: "", citations: [], tools: [] };
    setTurns((t) => [...t, ...(userText ? [{ role: "user", text: userText } as Turn] : []), cur]);
    const push = () => setTurns((t) => [...t]); // cur is mutated in place; re-render
    try {
      await sse(path, body, (type, d) => {
        if (type === "conversation") setConv(d.conversationId);
        else if (type === "text-delta") { cur.text += d.text; push(); }
        else if (type === "citation") { cur.citations!.push(d as never); push(); }
        else if (type === "tool-call") { cur.tools!.push({ name: d.name, args: d.args }); push(); }
        else if (type === "tool-result") { const t = cur.tools!.find((x) => x.name === d.name && x.result === undefined); if (t) t.result = d.result; push(); }
        else if (type === "handoff") { cur.handoff = d.reason; push(); }
        else if (type === "ui") { cur.ui = d.spec; push(); }
        else if (type === "confirmation-required") { cur.confirm = { id: d.confirmationId, summary: d.summary }; push(); }
        else if (type === "client-action") { cur.clientAction = { toolCallId: d.toolCallId, name: d.name }; push(); }
        else if (type === "finish") { cur.usage = d.usage; cur.reason = d.reason; push(); }
        else if (type === "error") { setErr(d.message); }
      });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false); setTimeout(() => ref.current?.scrollTo({ top: 1e6 }), 30);
  };
  const chat = async (m: string) => run(`${base}/agents/${agent.id}/chat`, { message: m, stream: true, conversation_id: conv ?? undefined, draft_config: { model, ...(draftInstructions ? { instructions: draftInstructions } : {}) } }, m);
  registerSend(chat);
  const confirm = (id: string, approve: boolean) => run(`${base}/conversations/${conv}/confirm?stream=true`, { confirmation_id: id, approve });
  const clientResult = (tool: string) => run(`${base}/conversations/${conv}/tool-result?stream=true`, { tool_call_id: tool, result: { ok: true, note: "Simulated in the Playground" } });

  return (
    <Panel title={<>{label} <Pill>{model}</Pill></>} actions={<button className="btn btn-ghost btn-sm" onClick={() => { setTurns([]); setConv(null); }}>Reset</button>} pad={false}>
      <div className="chat" ref={ref} aria-live="polite">
        {turns.length === 0 && <div className="hint">Say something to test this agent. Retrieved sources, tool calls, tokens and credits appear under each answer.</div>}
        {turns.map((t, i) => (
          <div key={i} style={{ display: "grid", gap: 4, justifyItems: t.role === "user" ? "end" : "start" }}>
            <div className={`b ${t.role === "user" ? "me" : ""}`}>{t.text || (t.role === "assistant" ? "…" : "")}</div>
            {t.tools?.map((x, j) => <div key={j} className="toolrow">⚙ {x.name}({JSON.stringify(x.args)}){x.result !== undefined ? `\n→ ${JSON.stringify(x.result).slice(0, 400)}` : ""}</div>)}
            {t.ui !== undefined && <div className="toolrow">UI: {JSON.stringify(t.ui).slice(0, 300)}</div>}
            {t.confirm && <div className="row-actions"><span className="hint">{t.confirm.summary}</span><button className="btn btn-primary btn-sm" disabled={busy} onClick={() => confirm(t.confirm!.id, true)}>Approve</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => confirm(t.confirm!.id, false)}>Deny</button></div>}
            {t.clientAction && <div className="row-actions"><span className="hint">Client action requested: {t.clientAction.name}</span><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => clientResult(t.clientAction!.toolCallId)}>Simulate result</button></div>}
            {t.role === "assistant" && (t.citations?.length || t.usage || t.handoff) && (
              <div className="meta">
                {t.citations?.map((c) => <span key={c.index} className="pill" title={c.snippet}>[{c.index}] {c.title}</span>)}
                {t.usage && <span>{t.usage.inputTokens}+{t.usage.outputTokens} tokens · {t.usage.credits} credit{t.usage.credits === 1 ? "" : "s"}</span>}
                {t.reason && t.reason !== "stop" && <Pill tone="warn">{t.reason}</Pill>}
                {t.handoff && <Pill tone="warn">handoff: {t.handoff}</Pill>}
              </div>
            )}
          </div>
        ))}
        <Err m={err} />
      </div>
    </Panel>
  );
}

export function Playground({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const models = useAsync(() => api<{ data: { id: string; label: string }[] }>("GET", "/models"), []);
  const [a, setA] = useState<string>(String(agent.config.model ?? "demo-extractive")); const [b, setB] = useState<string>("");
  const [compare, setCompare] = useState(false); const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState(""); const senders = useRef<Record<string, (m: string) => Promise<void>>>({});
  const list = models.data?.data ?? [{ id: "demo-extractive", label: "Demo" }];

  const submit = (e: FormEvent) => { e.preventDefault(); const m = msg.trim(); if (!m) return; setMsg(""); void Promise.all(Object.values(senders.current).map((f) => f(m))); };
  return (
    <div className="stack">
      <Panel title="Playground settings">
        <div className="form-row" style={{ alignItems: "center" }}>
          <label className="field" style={{ minWidth: 200 }}>Model<select className="input" value={a} onChange={(e) => setA(e.target.value)}>{list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
          <label className="chk"><input type="checkbox" checked={compare} onChange={(e) => { setCompare(e.target.checked); if (e.target.checked && !b) setB(list.find((m) => m.id !== a)?.id ?? a); }} /> Compare side by side</label>
          {compare && <label className="field" style={{ minWidth: 200 }}>Model B<select className="input" value={b} onChange={(e) => setB(e.target.value)}>{list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
        </div>
        <label className="field" style={{ marginTop: 12 }}>Draft instructions (override, not saved)<textarea className="input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Leave empty to use the published instructions. Try a change here before publishing it." style={{ minHeight: 70 }} /></label>
        <p className="hint" style={{ marginTop: 8 }}>Only models whose API keys are configured on this deployment appear. The Demo model answers extractively from your sources and needs no key.</p>
      </Panel>
      <div className={compare ? "grid2" : ""}>
        <Column ws={ws} agent={agent} model={a} label={compare ? "A" : "Agent"} draftInstructions={draft} send={null} registerSend={(f) => { senders.current.a = f; }} />
        {compare && <Column ws={ws} agent={agent} model={b} label="B" draftInstructions={draft} send={null} registerSend={(f) => { senders.current.b = f; }} />}
      </div>
      <form className="panel chat-in" onSubmit={submit}><input className="input" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message the agent…" aria-label="Message" /><button className="btn btn-primary">Send</button></form>
    </div>
  );
}
