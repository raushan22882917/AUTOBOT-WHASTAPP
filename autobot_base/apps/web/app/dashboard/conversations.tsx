"use client";
import { useState } from "react";
import { api, canWorkInbox, type Workspace } from "./api";
import { Empty, Err, Loading, PageHead, Panel, Pill, ago, useAsync, when } from "./ui";

interface Conv { id: string; agentId: string; channel: string; status: string; title: string | null; updatedAt: string }
interface Msg { id: string; role: string; content: string; model: string | null; inputTokens: number; outputTokens: number; latencyMs: number | null; parts: { citations?: { index: number; title: string }[]; toolTrace?: { name: string }[] }; rating: number | null; createdAt: string }

export function Conversations({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}`; const work = canWorkInbox(ws.role);
  const [q, setQ] = useState(""); const [applied, setApplied] = useState(""); const [channel, setChannel] = useState(""); const [status, setStatus] = useState(""); const [sel, setSel] = useState<string | null>(null);
  const qs = new URLSearchParams({ limit: "50", ...(applied ? { q: applied } : {}), ...(channel ? { channel } : {}), ...(status ? { status } : {}) }).toString();
  const list = useAsync(() => api<{ data: Conv[]; next_cursor: string | null }>("GET", `${base}/conversations?${qs}`), [base, qs]);
  return (
    <>
      <PageHead title="Conversations" sub="Search and review every conversation across channels." actions={<><a className="btn btn-ghost btn-sm" href={`/api/v1${base}/conversations/export?format=csv`}>Export CSV</a><a className="btn btn-ghost btn-sm" href={`/api/v1${base}/conversations/export?format=json`}>Export JSON</a></>} />
      <form className="form-row" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setApplied(q); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search message text…" aria-label="Search" />
        <select className="input" style={{ maxWidth: 160 }} value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Channel"><option value="">All channels</option>{["widget", "api", "telegram", "slack", "whatsapp", "messenger", "email", "twilio_voice", "mcp"].map((c) => <option key={c}>{c}</option>)}</select>
        <select className="input" style={{ maxWidth: 140 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option>{["open", "handoff", "closed"].map((c) => <option key={c}>{c}</option>)}</select>
        <button className="btn btn-ghost">Search</button>
      </form>
      <Err m={list.error} />
      <div className="inbox">
        <Panel pad={false}>{!list.data ? <Loading /> : list.data.data.length === 0 ? <Empty icon="inbox">No conversations match.</Empty> : list.data.data.map((c) => (
          <div key={c.id} className={`tk${sel === c.id ? " on" : ""}`} onClick={() => setSel(c.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(c.id)}><div>{c.title ?? "Conversation"}</div><div className="meta"><Pill>{c.channel}</Pill><Pill tone={c.status === "handoff" ? "warn" : c.status === "closed" ? undefined : "ok"}>{c.status}</Pill><span>{ago(c.updatedAt)}</span></div></div>))}</Panel>
        {sel ? <Thread key={sel} ws={ws} id={sel} work={work} /> : <Panel><Empty icon="inbox">Select a conversation.</Empty></Panel>}
      </div>
    </>
  );
}

function Thread({ ws, id, work }: { ws: Workspace; id: string; work: boolean }) {
  const base = `/workspaces/${ws.id}`;
  const m = useAsync(() => api<{ data: Msg[] }>("GET", `${base}/conversations/${id}/messages`), [base, id]);
  const runs = useAsync(() => api<{ data: { id: string; procedure: string; status: string; trace: { event: string; step?: number; detail?: unknown }[] }[] }>("GET", `${base}/conversations/${id}/procedure-runs`), [base, id]);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack">
      <Panel title="Messages" actions={work && <button className="btn btn-ghost btn-sm" onClick={async () => { try { await api("POST", `${base}/conversations/${id}/takeover`, {}); setErr("Taken over — continue in the Inbox."); } catch (e) { setErr((e as Error).message); } }}>Take over</button>} pad={false}>
        {!m.data ? <Loading /> : <div className="chat" style={{ maxHeight: 520 }}>{m.data.data.filter((x) => x.role !== "tool").map((x) => (
          <div key={x.id} style={{ display: "grid", justifyItems: x.role === "user" ? "end" : "start", gap: 4 }}>
            <div className={`b ${x.role === "user" ? "me" : x.role === "human" ? "human" : ""}`}>{x.content || "(no text)"}</div>
            <div className="meta">{x.role === "human" && <Pill tone="ok">human</Pill>}{x.parts.citations?.map((c) => <Pill key={c.index}>[{c.index}] {c.title}</Pill>)}{x.parts.toolTrace?.map((t, i) => <Pill key={i}>⚙ {t.name}</Pill>)}{x.model && <span>{x.model} · {x.inputTokens}+{x.outputTokens} tok{x.latencyMs ? ` · ${x.latencyMs}ms` : ""}</span>}{x.rating === 1 && <Pill tone="ok">👍</Pill>}{x.rating === -1 && <Pill tone="bad">👎</Pill>}<span>{when(x.createdAt)}</span></div>
          </div>))}</div>}
      </Panel>
      <Err m={err} />
      {runs.data && runs.data.data.length > 0 && <Panel title="Procedure traces" pad={false}>{runs.data.data.map((r) => <div key={r.id} className="panel-b"><b>{r.procedure}</b> <Pill>{r.status}</Pill><pre className="code" style={{ marginTop: 8 }}>{r.trace.map((t) => `${t.step ?? "·"} ${t.event}${t.detail ? " " + JSON.stringify(t.detail) : ""}`).join("\n")}</pre></div>)}</Panel>}
    </div>
  );
}
