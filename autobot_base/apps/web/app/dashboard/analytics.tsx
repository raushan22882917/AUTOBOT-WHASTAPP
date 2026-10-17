"use client";
import { useState } from "react";
import { api, canWriteAgents, type Workspace } from "./api";
import { Empty, Err, Loading, PageHead, Panel, Stat, fmtPct, useAsync } from "./ui";

interface Overview {
  conversations: number; user_messages: number; answers: number; handoff_rate: number; resolution_rate: number; csat: number | null; feedback: { rated: number; positive: number; negative: number };
  credits: number; tokens: { input: number; output: number }; latency_ms: { p50: number | null; p95: number | null }; by_channel: { channel: string; conversations: number }[]; daily: { day: string; conversations: number }[];
  unanswered: { question: string; count: number }[]; top_topics: { topic: string; count: number }[];
}

export function Analytics({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}`; const write = canWriteAgents(ws.role);
  const [days, setDays] = useState(30); const [agent, setAgent] = useState("");
  const agents = useAsync(() => api<{ data: { id: string; name: string }[] }>("GET", `${base}/agents?limit=100`), [base]);
  const from = new Date(Date.now() - days * 86400_000).toISOString();
  const q = new URLSearchParams({ from, ...(agent ? { agent_id: agent } : {}) }).toString();
  const o = useAsync(() => api<Overview>("GET", `${base}/analytics?${q}`), [base, q]);
  const [fix, setFix] = useState<{ q: string } | null>(null); const [answer, setAnswer] = useState(""); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const max = Math.max(1, ...(o.data?.daily.map((d) => d.conversations) ?? [1]));
  return (
    <>
      <PageHead title="Analytics" sub="How your agents are performing." actions={<><select className="input" style={{ height: 34, width: 140 }} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Range">{[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select><select className="input" style={{ height: 34, width: 160 }} value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent"><option value="">All agents</option>{agents.data?.data.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select><a className="btn btn-ghost btn-sm" href={`/api/v1${base}/analytics?${q}&format=csv`}>CSV</a></>} />
      <Err m={o.error ?? err} />
      {!o.data ? <Loading /> : <div className="stack">
        <div className="grid4"><Stat label="Conversations" value={o.data.conversations} /><Stat label="Resolved without a human" value={fmtPct(o.data.resolution_rate)} /><Stat label="Handoff rate" value={fmtPct(o.data.handoff_rate)} /><Stat label="Helpful (thumbs up)" value={fmtPct(o.data.csat)} hint={`${o.data.feedback.rated} rated`} /></div>
        <div className="grid4"><Stat label="Answers" value={o.data.answers} /><Stat label="Credits used" value={o.data.credits} /><Stat label="Latency p50" value={o.data.latency_ms.p50 == null ? "—" : `${o.data.latency_ms.p50} ms`} /><Stat label="Latency p95" value={o.data.latency_ms.p95 == null ? "—" : `${o.data.latency_ms.p95} ms`} /></div>
        <Panel title="Conversations per day" pad={false}>{o.data.daily.length === 0 ? <Empty icon="inbox">No data in this range.</Empty> : <div className="bars" role="img" aria-label="Conversations per day">{o.data.daily.map((d) => <i key={d.day} title={`${d.day}: ${d.conversations}`} style={{ height: `${(d.conversations / max) * 100}%` }} />)}</div>}</Panel>
        <div className="grid2">
          <Panel title="Channels" pad={false}>{o.data.by_channel.length === 0 ? <Empty icon="inbox">—</Empty> : <table className="table"><tbody>{o.data.by_channel.map((c) => <tr key={c.channel}><td>{c.channel}</td><td style={{ textAlign: "right" }}>{c.conversations}</td></tr>)}</tbody></table>}</Panel>
          <Panel title="Top topics (keyword frequency)" pad={false}>{o.data.top_topics.length === 0 ? <Empty icon="inbox">—</Empty> : <table className="table"><tbody>{o.data.top_topics.slice(0, 8).map((c) => <tr key={c.topic}><td>{c.topic}</td><td style={{ textAlign: "right" }}>{c.count}</td></tr>)}</tbody></table>}</Panel>
        </div>
        <Panel title="Unanswered questions" pad={false}>
          {msg && <div className="notice" style={{ margin: 16 }}>{msg}</div>}
          {o.data.unanswered.length === 0 ? <Empty icon="inbox">Nothing unanswered. Questions the agent couldn't answer appear here so you can teach it.</Empty> : <table className="table"><tbody>{o.data.unanswered.map((u) => <tr key={u.question}><td>{u.question}</td><td>{u.count}×</td><td style={{ textAlign: "right" }}>{write && agent && <button className="btn btn-ghost btn-sm" onClick={() => { setFix({ q: u.question }); setAnswer(""); }}>Add answer</button>}</td></tr>)}</tbody></table>}
          {!agent && write && o.data.unanswered.length > 0 && <p className="hint" style={{ padding: "0 20px 16px" }}>Select an agent above to add answers.</p>}
          {fix && <div className="panel-b stack" style={{ borderTop: "1px solid var(--border)" }}><b>{fix.q}</b><textarea className="input" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="The correct answer…" /><div className="row-actions"><button className="btn btn-primary btn-sm" disabled={!answer.trim()} onClick={async () => { try { await api("POST", `${base}/agents/${agent}/improve`, { question: fix.q, answer }); setMsg("Added as a Q&A source. Re-ask the question in the Playground to verify."); setFix(null); } catch (e) { setErr((e as Error).message); } }}>Save as Q&A source</button><button className="btn btn-ghost btn-sm" onClick={() => setFix(null)}>Cancel</button></div></div>}
        </Panel>
      </div>}
    </>
  );
}
