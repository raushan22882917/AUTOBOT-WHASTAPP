"use client";
import { useState, type FormEvent } from "react";
import { api, canWriteAgents, type Agent, type Workspace } from "./api";
import { ActionsTab, ProceduresTab } from "./actions";
import { ConfigTab, EmbedTab, EvalsTab } from "./agent-config";
import { Knowledge } from "./knowledge";
import { Onboarding } from "./onboarding";
import { Playground } from "./playground";
import { Empty, Err, Loading, PageHead, Panel, Pill, Tabs, ago, useAsync } from "./ui";

export function AgentsList({ ws, open, go }: { ws: Workspace; open: (id: string) => void; go: (p: string) => void }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents`;
  const { data, error, reload } = useAsync(() => api<{ data: Agent[] }>("GET", `${base}?limit=100`), [base]);
  const [err, setErr] = useState<string | null>(null);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget);
    try { const r = await api<{ agent: Agent }>("POST", base, { name: String(f.get("name")), instructions: String(f.get("instructions") ?? "") }); open(r.agent.id); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <>
      <PageHead title="Agents" sub={`Build and test the agents in ${ws.name}.`} />
      {data && <Onboarding ws={ws} agents={data.data} go={go} />}
      {write && <Panel title="New agent"><form onSubmit={create} className="stack"><input className="input" name="name" placeholder="Name, e.g. Support agent" required maxLength={100} /><textarea className="input" name="instructions" placeholder="Instructions (optional): how should this agent behave?" /><div><button className="btn btn-primary">Create agent</button></div></form></Panel>}
      <Err m={err ?? error} />
      <div style={{ height: 16 }} />
      <Panel title="All agents" pad={false}>
        {!data ? <Loading /> : data.data.length === 0 ? <Empty icon="agents">No agents yet. Create your first one above.</Empty> : <div className="list">{data.data.map((a) => (
          <div key={a.id} style={{ cursor: "pointer" }} onClick={() => open(a.id)}><div>{a.name} <Pill>v{a.version}</Pill> <Pill tone={a.published ? "ok" : undefined}>{a.published ? "Published" : "Draft"}</Pill> <Pill>{String(a.config.model ?? "demo-extractive")}</Pill><small>Updated {ago(a.updatedAt)}</small></div>
            {write && <button className="btn btn-danger btn-sm" onClick={async (e) => { e.stopPropagation(); if (confirm(`Delete “${a.name}” and all its sources?`)) { await api("DELETE", `${base}/${a.id}`); void reload(); } }}>Delete</button>}</div>))}</div>}
      </Panel>
    </>
  );
}

type AgentTab = "playground" | "knowledge" | "actions" | "procedures" | "config" | "embed" | "evals";
const TABS: [AgentTab, string][] = [["playground", "Playground"], ["knowledge", "Knowledge"], ["actions", "Actions"], ["procedures", "Procedures"], ["config", "Config"], ["embed", "Embed"], ["evals", "Evals"]];

export function AgentPage({ ws, id, tab, go }: { ws: Workspace; id: string; tab: string; go: (path: string) => void }) {
  const { data, error, reload } = useAsync(() => api<{ agent: Agent }>("GET", `/workspaces/${ws.id}/agents/${id}`), [ws.id, id]);
  const t = (TABS.some(([k]) => k === tab) ? tab : "playground") as AgentTab;
  if (error) return <><PageHead title="Agent" /><Err m={error} /><button className="btn btn-ghost" onClick={() => go("agents")}>Back to agents</button></>;
  if (!data) return <Loading />;
  const agent = data.agent;
  return (
    <>
      <PageHead title={<>{agent.name} <Pill>v{agent.version}</Pill> <Pill tone={agent.published ? "ok" : undefined}>{agent.published ? "Published" : "Draft"}</Pill></>} sub={<a href="#/agents" style={{ textDecoration: "underline" }}>← All agents</a>} actions={canWriteAgents(ws.role) && (agent.published
        ? <button className="btn btn-ghost btn-sm" onClick={async () => { await api("POST", `/workspaces/${ws.id}/agents/${id}/unpublish`); await reload(); }}>Unpublish</button>
        : <button className="btn btn-accent btn-sm" onClick={async () => { try { await api("POST", `/workspaces/${ws.id}/agents/${id}/publish`); await reload(); } catch (e) { if ((e as { code?: string }).code === "payment_required") go("settings/billing"); else alert((e as Error).message); } }}>Publish</button>)} />
      <Tabs tabs={TABS} value={t} onChange={(k) => go(`agents/${id}/${k}`)} />
      {t === "playground" && <Playground ws={ws} agent={agent} />}
      {t === "knowledge" && <Knowledge ws={ws} agent={agent} />}
      {t === "actions" && <ActionsTab ws={ws} agent={agent} />}
      {t === "procedures" && <ProceduresTab ws={ws} agent={agent} />}
      {t === "config" && <ConfigTab ws={ws} agent={agent} onSaved={() => void reload()} />}
      {t === "embed" && <EmbedTab ws={ws} agent={agent} />}
      {t === "evals" && <EvalsTab ws={ws} agent={agent} />}
    </>
  );
}
