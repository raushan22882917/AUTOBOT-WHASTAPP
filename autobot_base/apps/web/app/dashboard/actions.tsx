"use client";
import { useState, type FormEvent } from "react";
import { api, canWriteAgents, type Agent, type Workspace } from "./api";
import { Empty, Err, Loading, Panel, Pill, useAsync } from "./ui";

interface Action { id: string; name: string; kind: string; builtin: string | null; description: string; parameters: object; http: { method: string; url: string } | null; requiresConfirmation: boolean; rateLimitPerMin: number; enabled: boolean }
interface Preset { key: string; description: string; note?: string; requiresConfirmation?: boolean }

export function ActionsTab({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents/${agent.id}`;
  const list = useAsync(() => api<{ data: Action[] }>("GET", `${base}/actions`), [base]);
  const presets = useAsync(() => api<{ data: Preset[] }>("GET", `/workspaces/${ws.id}/action-presets`), [ws.id]);
  const [err, setErr] = useState<string | null>(null); const [mode, setMode] = useState<"http" | "client">("http");

  async function custom(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget); const form = e.currentTarget;
    try {
      let parameters: unknown = { type: "object", properties: {} }; let body: unknown; let headers: unknown; let map: unknown;
      try { parameters = JSON.parse(String(f.get("params") || "{}")); if (f.get("body")) body = JSON.parse(String(f.get("body"))); if (f.get("headers")) headers = JSON.parse(String(f.get("headers"))); if (f.get("map")) map = JSON.parse(String(f.get("map"))); } catch { throw new Error("Parameters, headers, body and response map must be valid JSON"); }
      const secret = String(f.get("secret") || "").trim();
      await api("POST", `${base}/actions`, {
        name: String(f.get("name")), description: String(f.get("description")), kind: mode, parameters, requiresConfirmation: f.get("confirm") === "on", rateLimitPerMin: Number(f.get("rate") || 30),
        ...(mode === "http" ? { http: { method: f.get("method"), url: String(f.get("url")), ...(headers ? { headers } : {}), ...(body !== undefined ? { body } : {}), ...(secret ? { auth: { type: f.get("authType"), secret } } : {}), ...(map ? { responseMap: map } : {}) } } : {}),
      });
      form.reset(); await list.reload();
    } catch (x) { setErr((x as Error).message); }
  }
  const usePreset = async (p: Preset) => { setErr(null); try { await api("POST", `${base}/actions/from-preset`, { preset: p.key }); await list.reload(); } catch (x) { setErr((x as Error).message); } };

  return (
    <div className="stack">
      <Err m={err ?? list.error} />
      <Panel title="Actions" pad={false}>
        {!list.data ? <Loading /> : list.data.data.length === 0 ? <Empty>No actions yet. Actions let the agent do things: look up orders, capture leads, notify Slack…</Empty> : <div className="list">{list.data.data.map((a) => (
          <div key={a.id}><div><code>{a.name}</code> <Pill>{a.kind === "http" ? `${a.http?.method} ${(a.http?.url ?? "").replace(/\{\{[^}]+\}\}/g, "…").slice(0, 40)}` : a.builtin ?? a.kind}</Pill> {a.requiresConfirmation && <Pill tone="warn">needs approval</Pill>} {!a.enabled && <Pill tone="bad">disabled</Pill>}<small>{a.description}</small></div>
            {write && <div className="row-actions"><button className="btn btn-ghost btn-sm" onClick={async () => { await api("PATCH", `${base}/actions/${a.id}`, { enabled: !a.enabled }); void list.reload(); }}>{a.enabled ? "Disable" : "Enable"}</button><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete ${a.name}?`)) { await api("DELETE", `${base}/actions/${a.id}`); void list.reload(); } }}>Delete</button></div>}</div>))}</div>}
      </Panel>
      {write && <Panel title="Add from preset" pad={false}>
        {!presets.data ? <Loading /> : <div className="list">{presets.data.data.map((p) => <div key={p.key}><div><code>{p.key}</code><small>{p.description}{p.note ? ` — ${p.note}` : ""}</small></div><button className="btn btn-ghost btn-sm" onClick={() => usePreset(p)}>Add</button></div>)}</div>}
      </Panel>}
      {write && <Panel title="Custom action builder">
        <div className="tabs" style={{ marginBottom: 16 }}><button type="button" aria-selected={mode === "http"} onClick={() => setMode("http")}>HTTP request</button><button type="button" aria-selected={mode === "client"} onClick={() => setMode("client")}>Browser action</button></div>
        <form onSubmit={custom} className="stack" key={mode}>
          <div className="grid2"><input className="input" name="name" placeholder="snake_case_name" pattern="[a-z][a-z0-9_]{2,40}" required /><input className="input" name="description" placeholder="What it does (the model reads this)" required minLength={5} /></div>
          <label className="field">Parameters (JSON Schema)<textarea className="input" name="params" defaultValue={'{\n  "type": "object",\n  "properties": {\n    "order_id": { "type": "string", "pattern": "^[A-Z]-\\\\d+$" }\n  },\n  "required": ["order_id"]\n}'} style={{ minHeight: 120, fontFamily: "ui-monospace, monospace", fontSize: 12.5 }} /></label>
          {mode === "http" && <>
            <div className="grid3"><select className="input" name="method" defaultValue="GET">{["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m}>{m}</option>)}</select><input className="input" name="url" placeholder="https://api.example.com/orders/{{args.order_id}}" style={{ gridColumn: "span 2" }} required /></div>
            <div className="grid3"><select className="input" name="authType" defaultValue="bearer"><option value="bearer">Bearer secret</option><option value="api_key">API-key header</option></select><input className="input" name="secret" placeholder="Secret name, e.g. ORDERS_KEY (create under Settings → Secrets)" style={{ gridColumn: "span 2" }} pattern="[A-Z][A-Z0-9_]{1,63}" /></div>
            <div className="grid3"><textarea className="input" name="headers" placeholder='Headers JSON {"x-tenant":"acme"}' /><textarea className="input" name="body" placeholder='Body template JSON {"order_id":"{{args.order_id}}"}' /><textarea className="input" name="map" placeholder='Response map JSON {"status":"data.status"}' /></div>
          </>}
          <div className="row-actions"><label className="chk"><input type="checkbox" name="confirm" /> Require human confirmation</label><input className="input" name="rate" type="number" min={1} max={600} defaultValue={30} style={{ maxWidth: 110 }} aria-label="Calls per minute" /><span className="hint">calls / minute</span></div>
          <p className="hint">Arguments are validated against the schema before any request; URLs are SSRF-checked; secrets are injected server-side and never shown to the model.</p>
          <div><button className="btn btn-primary">Create action</button></div>
        </form>
      </Panel>}
    </div>
  );
}

interface Procedure { id: string; name: string; triggers: string[]; sourceText: string; steps: { type: string }[]; enabled: boolean }
export function ProceduresTab({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents/${agent.id}/procedures`;
  const { data, error, reload } = useAsync(() => api<{ data: Procedure[] }>("GET", base), [base]);
  const [text, setText] = useState("1. Ask for the order number\n2. Call lookup_order with order_id = order_number\n3. If result.status is shipped, go to step 5 otherwise go to step 4\n4. Say Your order hasn't shipped yet.\n5. Say It's on its way!\n6. End");
  const [preview, setPreview] = useState<{ steps: { type: string }[]; warnings: string[] } | null>(null); const [err, setErr] = useState<string | null>(null);
  async function create(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); setErr(null); try { await api("POST", base, { name: String(f.get("name")), triggers: String(f.get("triggers")).split(",").map((x) => x.trim()).filter(Boolean), text }); void reload(); } catch (x) { setErr((x as Error).message); } }
  return (
    <div className="stack">
      <p className="hint">Procedures are deterministic step-by-step flows. When a user message matches a trigger, the agent follows the steps (ask, call actions, branch on results, hand off) without calling the model, and every run keeps an execution trace.</p>
      <Err m={err ?? error} />
      {write && <Panel title="New procedure"><form onSubmit={create} className="stack">
        <div className="grid2"><input className="input" name="name" placeholder="Name, e.g. Order status" required /><input className="input" name="triggers" placeholder="Trigger phrases, comma separated" required /></div>
        <textarea className="input" value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} style={{ minHeight: 170, fontFamily: "ui-monospace, monospace", fontSize: 12.5 }} aria-label="Steps" />
        <div className="row-actions"><button type="button" className="btn btn-ghost" onClick={async () => { try { setPreview(await api("POST", `${base}/compile`, { text })); } catch (x) { setErr((x as Error).message); } }}>Preview steps</button><button className="btn btn-primary">Create</button></div>
        {preview && <div className="stack"><div className="toolrow">{preview.steps.map((s, i) => `${i + 1}. ${JSON.stringify(s)}`).join("\n")}</div>{preview.warnings.map((w) => <p key={w} className="err">{w}</p>)}{!preview.warnings.length && <Pill tone="ok">No warnings</Pill>}</div>}
      </form></Panel>}
      <Panel title="Procedures" pad={false}>{!data ? <Loading /> : data.data.length === 0 ? <Empty>No procedures yet.</Empty> : <div className="list">{data.data.map((p) => <div key={p.id}><div>{p.name} <Pill>{p.steps.length} steps</Pill><small>Triggers: {p.triggers.join(", ")}</small></div>{write && <button className="btn btn-danger btn-sm" onClick={async () => { await api("DELETE", `${base}/${p.id}`); void reload(); }}>Delete</button>}</div>)}</div>}</Panel>
    </div>
  );
}
