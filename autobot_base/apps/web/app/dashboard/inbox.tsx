"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, canWorkInbox, readSse, type Workspace } from "./api";
import { Empty, Err, Loading, PageHead, Panel, Pill, ago, when, useAsync } from "./ui";

interface Ticket { id: string; conversation_id: string; status: string; priority: string; reason: string; assignee_id: string | null; assignee_email: string | null; sla_due_at: string | null; first_response_at: string | null; overdue: boolean; title: string | null; channel: string; agent_name: string; last_message: string | null; created_at: string }
interface Detail { ticket: { id: string; conversationId: string; status: string; priority: string; assigneeId: string | null }; messages: { id: string; role: string; content: string; createdAt: string }[]; notes: { id: string; body: string; createdAt: string }[] }

export function Inbox({ ws, meId }: { ws: Workspace; meId: string }) {
  const work = canWorkInbox(ws.role); const base = `/workspaces/${ws.id}`;
  const [filter, setFilter] = useState<"open" | "mine" | "none" | "overdue" | "resolved">("open"); const [sel, setSel] = useState<string | null>(null);
  const qs = filter === "mine" ? "?assignee=me&status=open" : filter === "none" ? "?assignee=none&status=open" : filter === "overdue" ? "?overdue=true" : filter === "resolved" ? "?status=resolved" : "?status=open";
  const list = useAsync(() => api<{ data: Ticket[] }>("GET", `${base}/tickets${qs}`), [base, qs]);
  const [live, setLive] = useState(false);
  const reloadRef = useRef(list.reload); reloadRef.current = list.reload;

  // realtime staff stream + presence heartbeat
  useEffect(() => {
    const ctl = new AbortController(); let stop = false;
    const connect = async () => {
      while (!stop) {
        try { const res = await fetch(`/api/v1${base}/events`, { signal: ctl.signal }); if (!res.ok || !res.body) throw new Error("x"); setLive(true); await readSse(res, (t) => { if (t === "message") void reloadRef.current(); }); }
        catch { /* reconnect */ } finally { setLive(false); }
        if (!stop) await new Promise((r) => setTimeout(r, 3000));
      }
    };
    void connect();
    const beat = () => void api("POST", `${base}/presence`).catch(() => {}); beat(); const t = setInterval(beat, 30_000);
    return () => { stop = true; ctl.abort(); clearInterval(t); };
  }, [base]);

  return (
    <>
      <PageHead title="Inbox" sub={<>Conversations handed off to people. <Pill tone={live ? "ok" : "warn"}>{live ? "live" : "reconnecting"}</Pill></>} />
      <div className="tabs">{(["open", "mine", "none", "overdue", "resolved"] as const).map((f) => <button key={f} aria-selected={filter === f} onClick={() => { setFilter(f); setSel(null); }}>{{ open: "Open", mine: "Mine", none: "Unassigned", overdue: "Overdue", resolved: "Resolved" }[f]}</button>)}</div>
      <div className="inbox">
        <Panel pad={false} title={`${list.data?.data.length ?? 0} tickets`}>
          {!list.data ? <Loading /> : list.data.data.length === 0 ? <Empty icon="inbox">Nothing here. 🎉</Empty> : list.data.data.map((t) => (
            <div key={t.id} className={`tk${sel === t.id ? " on" : ""}`} onClick={() => setSel(t.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(t.id)}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span><span className={`dot ${t.overdue ? "bad" : t.status === "open" ? "warn" : "ok"}`} /> {t.title ?? "Conversation"}</span><small>{ago(t.created_at)}</small></div>
              <small>{t.reason} · {t.channel} · {t.agent_name}</small><small>{t.last_message?.slice(0, 80)}</small>
              <div className="meta"><Pill>{t.priority}</Pill>{t.assignee_email ? <Pill>{t.assignee_email}</Pill> : <Pill tone="warn">unassigned</Pill>}{t.overdue && <Pill tone="bad">SLA overdue</Pill>}</div>
            </div>))}
        </Panel>
        {sel ? <TicketPane key={sel} ws={ws} id={sel} meId={meId} work={work} onChanged={() => void list.reload()} /> : <Panel><Empty icon="inbox">Select a ticket.</Empty></Panel>}
      </div>
    </>
  );
}

function TicketPane({ ws, id, meId, work, onChanged }: { ws: Workspace; id: string; meId: string; work: boolean; onChanged: () => void }) {
  const base = `/workspaces/${ws.id}`;
  const d = useAsync(() => api<Detail>("GET", `${base}/tickets/${id}`), [base, id], 4000);
  const canned = useAsync(() => api<{ data: { id: string; title: string; body: string }[] }>("GET", `${base}/canned-replies`), [base]);
  const [text, setText] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [summary, setSummary] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [d.data?.messages.length]);
  const act = useCallback(async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); await d.reload(); onChanged(); } catch (e) { setErr((e as Error).message); } }, [d, onChanged]);
  if (!d.data) return <Panel><Loading /></Panel>;
  const t = d.data.ticket; const cid = t.conversationId; const mine = t.assigneeId === meId;
  return (
    <div className="stack">
      <Panel title={<>Ticket <Pill>{t.status}</Pill> <Pill>{t.priority}</Pill></>} actions={work && <>
        {!mine && <button className="btn btn-ghost btn-sm" onClick={() => act(() => api("POST", `${base}/tickets/${id}/claim`))}>Claim</button>}
        <select className="input" style={{ height: 30, width: 110 }} value={t.priority} aria-label="Priority" onChange={(e) => act(() => api("PATCH", `${base}/tickets/${id}`, { priority: e.target.value }))}>{["low", "normal", "high", "urgent"].map((p) => <option key={p}>{p}</option>)}</select>
        {t.status !== "resolved" ? <button className="btn btn-ghost btn-sm" onClick={() => act(() => api("PATCH", `${base}/tickets/${id}`, { status: "resolved" }))}>Resolve</button> : <button className="btn btn-ghost btn-sm" onClick={() => act(() => api("PATCH", `${base}/tickets/${id}`, { status: "open" }))}>Reopen</button>}
        <button className="btn btn-ghost btn-sm" title="Let the AI agent continue this conversation" onClick={() => act(() => api("POST", `${base}/conversations/${cid}/handback`))}>Hand back to agent</button></>} pad={false}>
        <div className="chat" style={{ maxHeight: 420 }}>
          {d.data.messages.filter((m) => m.role !== "tool").map((m) => <div key={m.id} style={{ display: "grid", justifyItems: m.role === "user" ? "start" : "end", gap: 2 }}><div className={`b ${m.role === "human" ? "me human" : m.role === "user" ? "" : "me"}`} style={m.role === "assistant" ? { background: "#262626", color: "#fff" } : undefined}>{m.content}</div><small className="hint">{m.role === "human" ? "team" : m.role === "assistant" ? "AI agent" : "customer"} · {ago(m.createdAt)}</small></div>)}
          <div ref={endRef} />
        </div>
        {work && <div className="chat-in" style={{ flexWrap: "wrap" }}>
          <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the customer…" style={{ minHeight: 70, flexBasis: "100%" }} aria-label="Reply" />
          <select className="input" style={{ maxWidth: 200 }} value="" aria-label="Canned replies" onChange={(e) => { const c = canned.data?.data.find((x) => x.id === e.target.value); if (c) setText(c.body); }}><option value="">Canned reply…</option>{canned.data?.data.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          <button className="btn btn-ghost btn-sm" onClick={() => act(async () => { setText((await api<{ draft: string }>("POST", `${base}/conversations/${cid}/draft-reply`)).draft); })}>Draft with AI</button>
          <button className="btn btn-ghost btn-sm" onClick={() => act(async () => { setSummary((await api<{ summary: string }>("POST", `${base}/conversations/${cid}/summarize`)).summary); })}>Summarize</button>
          <span style={{ flex: 1 }} />
          <button className="btn btn-primary" disabled={!text.trim()} onClick={() => act(async () => { await api("POST", `${base}/conversations/${cid}/human-reply`, { text }); setText(""); })}>Send reply</button>
        </div>}
      </Panel>
      <Err m={err} />
      {summary && <Panel title="Summary (Backstage)"><pre className="code" style={{ whiteSpace: "pre-wrap" }}>{summary}</pre></Panel>}
      <Panel title="Internal notes" pad={false}>
        {d.data.notes.length === 0 ? <Empty icon="inbox">No notes. Notes are never shown to the customer.</Empty> : <div className="list">{d.data.notes.map((n) => <div key={n.id}><div style={{ whiteSpace: "pre-wrap" }}>{n.body}<small>{when(n.createdAt)}</small></div></div>)}</div>}
        {work && <form className="panel-b form-row" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api("POST", `${base}/tickets/${id}/notes`, { body: note }); setNote(""); }); }}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an internal note" /><button className="btn btn-ghost" disabled={!note.trim()}>Add</button></form>}
      </Panel>
    </div>
  );
}
