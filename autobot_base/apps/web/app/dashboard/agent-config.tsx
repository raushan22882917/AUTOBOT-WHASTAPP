"use client";
import { useState, type FormEvent } from "react";
import { api, canWriteAgents, isAdmin, type Agent, type Workspace } from "./api";
import { useToast } from "./toast";
import { Empty, Err, Loading, Panel, Pill, CopyBtn, lines, when, useAsync } from "./ui";

const TONES = ["friendly", "professional", "concise", "playful"];

export function ConfigTab({ ws, agent, onSaved }: { ws: Workspace; agent: Agent; onSaved: () => void }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents/${agent.id}`; const c = agent.config;
  const models = useAsync(() => api<{ data: { id: string; label: string }[] }>("GET", "/models"), []);
  const versions = useAsync(() => api<{ data: { version: number; note: string | null; createdAt: string; name: string }[] }>("GET", `${base}/versions`), [base, agent.version]);
  const toast = useToast(); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); setOk(false); setBusy(true);
    const f = new FormData(e.currentTarget); const chk = (n: string) => f.get(n) === "on"; const cap = String(f.get("cap") ?? "").trim();
    try {
      await api("PATCH", base, {
        name: String(f.get("name")), instructions: String(f.get("instructions")), note: String(f.get("note") || "") || undefined,
        config: {
          tone: f.get("tone"), model: f.get("model"), fallbackModel: f.get("fallbackModel") || null, temperature: Number(f.get("temperature")), maxResponseTokens: Number(f.get("maxTokens")),
          greeting: f.get("greeting"), fallbackMessage: f.get("fallback"), languages: String(f.get("languages")).split(",").map((x) => x.trim()).filter(Boolean),
          suggestedQuestions: lines(String(f.get("suggested"))), guardrails: lines(String(f.get("guardrails"))), minSimilarity: Number(f.get("minSim")),
          enableInteractiveUi: chk("ui"), monthlyCreditCap: cap ? Number(cap) : null,
          handoff: { onUserRequest: chk("h_user"), onNoMatch: chk("h_nomatch"), onNegativeSentiment: chk("h_sent"), onActionFailure: chk("h_fail"), keywords: String(f.get("h_kw")).split(",").map((x) => x.trim()).filter(Boolean), slaFirstResponseMinutes: Number(f.get("h_sla")) },
          theme: { primary: f.get("primary"), position: f.get("position"), title: f.get("title"), dark: chk("dark") },
          allowedOrigins: lines(String(f.get("origins"))),
        },
      });
      setOk(true); toast.ok("Saved as a new version"); onSaved();
    } catch (x) { setErr((x as Error).message); toast.bad((x as Error).message); } finally { setBusy(false); }
  }
  const h = c.handoff ?? {}; const t = c.theme ?? {};
  return (
    <div className="stack">
      <form onSubmit={save} className="stack" key={agent.version}>
        <fieldset disabled={!write} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 16 }}>
          <Panel title="Identity & behaviour">
            <div className="stack">
              <label className="field">Name<input className="input" name="name" defaultValue={agent.name} required maxLength={100} /></label>
              <label className="field">Instructions<textarea className="input" name="instructions" defaultValue={agent.instructions} style={{ minHeight: 140 }} placeholder="Role, policies, what to do and not do…" /></label>
              <div className="grid3">
                <label className="field">Tone<select className="input" name="tone" defaultValue={c.tone ?? "friendly"}>{TONES.map((x) => <option key={x}>{x}</option>)}</select></label>
                <label className="field">Languages (comma separated)<input className="input" name="languages" defaultValue={(c.languages ?? ["en"]).join(", ")} /></label>
                <label className="field">Min. similarity ({c.minSimilarity ?? 0.2})<input className="input" name="minSim" type="number" step="0.05" min={0} max={1} defaultValue={c.minSimilarity ?? 0.2} /></label>
              </div>
              <label className="field">Guardrails (one rule per line)<textarea className="input" name="guardrails" defaultValue={(c.guardrails ?? []).join("\n")} placeholder={"Never give legal advice\nNever promise refunds"} /></label>
            </div>
          </Panel>
          <Panel title="Model & cost">
            <div className="grid3">
              <label className="field">Model<select className="input" name="model" defaultValue={c.model ?? "demo-extractive"}>{(models.data?.data ?? [{ id: "demo-extractive", label: "Demo" }]).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}{c.model && !(models.data?.data ?? []).some((m) => m.id === c.model) && <option value={c.model}>{c.model} (not configured)</option>}</select></label>
              <label className="field">Fallback model<select className="input" name="fallbackModel" defaultValue={c.fallbackModel ?? ""}><option value="">None</option>{(models.data?.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
              <label className="field">Temperature<input className="input" name="temperature" type="number" step="0.1" min={0} max={1} defaultValue={c.temperature ?? 0.2} /></label>
              <label className="field">Max response tokens<input className="input" name="maxTokens" type="number" min={64} max={4096} defaultValue={c.maxResponseTokens ?? 800} /></label>
              <label className="field">Monthly credit cap (agent)<input className="input" name="cap" type="number" min={1} defaultValue={c.monthlyCreditCap ?? ""} placeholder="No cap" /></label>
              <label className="chk" style={{ alignSelf: "end" }}><input type="checkbox" name="ui" defaultChecked={Boolean(c.enableInteractiveUi)} /> Allow interactive UI (cards/buttons/forms)</label>
            </div>
          </Panel>
          <Panel title="Conversation copy">
            <div className="stack">
              <label className="field">Greeting<input className="input" name="greeting" defaultValue={c.greeting ?? ""} /></label>
              <label className="field">Fallback message (no good match)<textarea className="input" name="fallback" defaultValue={c.fallbackMessage ?? ""} style={{ minHeight: 70 }} /></label>
              <label className="field">Suggested questions (one per line)<textarea className="input" name="suggested" defaultValue={(c.suggestedQuestions ?? []).join("\n")} style={{ minHeight: 70 }} /></label>
            </div>
          </Panel>
          <Panel title="Human handoff rules">
            <div className="stack">
              <label className="chk"><input type="checkbox" name="h_user" defaultChecked={h.onUserRequest ?? true} /> When the user asks for a human</label>
              <label className="chk"><input type="checkbox" name="h_nomatch" defaultChecked={Boolean(h.onNoMatch)} /> When nothing relevant is found</label>
              <label className="chk"><input type="checkbox" name="h_sent" defaultChecked={Boolean(h.onNegativeSentiment)} /> On strongly negative sentiment (keyword heuristic)</label>
              <label className="chk"><input type="checkbox" name="h_fail" defaultChecked={h.onActionFailure ?? true} /> When an action fails</label>
              <div className="grid2"><label className="field">Keywords (comma separated)<input className="input" name="h_kw" defaultValue={(h.keywords ?? []).join(", ")} placeholder="chargeback, lawyer" /></label><label className="field">First-response SLA (minutes)<input className="input" name="h_sla" type="number" min={1} defaultValue={h.slaFirstResponseMinutes ?? 15} /></label></div>
            </div>
          </Panel>
          <Panel title="Widget appearance & access">
            <div className="grid3">
              <label className="field">Title<input className="input" name="title" defaultValue={t.title ?? "Chat with us"} /></label>
              <label className="field">Colour<input className="input" name="primary" type="color" defaultValue={t.primary ?? "#111111"} style={{ padding: 4 }} /></label>
              <label className="field">Position<select className="input" name="position" defaultValue={t.position ?? "right"}><option>right</option><option>left</option></select></label>
              <label className="chk"><input type="checkbox" name="dark" defaultChecked={Boolean(t.dark)} /> Dark mode</label>
            </div>
            <label className="field" style={{ marginTop: 14 }}>Allowed embedding origins (one per line, e.g. https://shop.example.com — empty allows any site)<textarea className="input" name="origins" defaultValue={(c.allowedOrigins ?? []).join("\n")} style={{ minHeight: 70 }} /></label>
          </Panel>
        </fieldset>
        <Err m={err} />
        {write && <div className="row-actions"><input className="input" name="note" placeholder="Version note (optional)" style={{ maxWidth: 280 }} /><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save as new version"}</button>{ok && <Pill tone="ok">Saved</Pill>}</div>}
      </form>
      <Panel title={`Versions (current v${agent.version})`} pad={false}>
        {!versions.data ? <Loading /> : <div className="list">{versions.data.data.map((v) => (
          <div key={v.version}><div>v{v.version} {v.version === agent.version && <Pill tone="ok">live</Pill>}<small>{v.note ?? "—"} · {when(v.createdAt)}</small></div>
            {write && v.version !== agent.version && <button className="btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Roll back to v${v.version}? This creates a new version.`)) { await api("POST", `${base}/versions/${v.version}/rollback`); onSaved(); } }}>Roll back</button>}</div>))}</div>}
      </Panel>
    </div>
  );
}

export function EmbedTab({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const base = `/workspaces/${ws.id}/agents/${agent.id}`;
  const embed = useAsync(() => api<{ public_key: string; embed_url: string; snippet: string }>("GET", `${base}/embed`), [base]);
  const [secret, setSecret] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack">
      <Panel title="Website widget">
        {!embed.data ? <Loading /> : <div className="stack">
          <p className="hint">Paste before <code>&lt;/body&gt;</code> on any page. The chat runs in an isolated iframe; set allowed origins in Config.</p>
          <pre className="code">{embed.data.snippet}</pre><div className="row-actions"><CopyBtn text={embed.data.snippet} /><a className="btn btn-ghost btn-sm" href={embed.data.embed_url} target="_blank" rel="noreferrer">Open full-page chat</a></div>
          <dl className="kv"><dt>Public key</dt><dd><code>{embed.data.public_key}</code></dd><dt>Full-page link</dt><dd><code>{embed.data.embed_url}</code></dd></dl>
        </div>}
      </Panel>
      {isAdmin(ws.role) && <Panel title="Identity verification">
        <p className="hint">Sign a short-lived HS256 JWT on <b>your server</b> with this secret (<code>sub</code>, <code>email</code>, <code>name</code>, <code>exp</code>) and call <code>Agentbase.identify(token)</code> so chats link to your logged-in user. Never expose the secret in browser code.</p>
        <Err m={err} />
        <div className="row-actions" style={{ marginTop: 10 }}>
          <button className="btn btn-ghost btn-sm" onClick={async () => { try { setSecret((await api<{ identity_secret: string }>("GET", `${base}/identity-secret`)).identity_secret); } catch (e) { setErr((e as Error).message); } }}>Reveal secret</button>
          <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm("Rotate the secret? Existing tokens stop working.")) setSecret((await api<{ identity_secret: string }>("POST", `${base}/identity-secret/rotate`)).identity_secret); }}>Rotate</button>
        </div>
        {secret && <div className="secret" style={{ marginTop: 10 }}>{secret}</div>}
      </Panel>}
      <Panel title="Client actions (host page)"><pre className="code">{`Agentbase.registerAction("open_cart", async (args) => {\n  location.href = "/cart";\n  return { opened: true };\n});`}</pre><p className="hint">Create an action of kind “client” in the Actions tab with the same name. Only handlers you register can ever run.</p></Panel>
    </div>
  );
}

interface EvalCase { id: string; question: string; expectedKeywords: string[]; expectedSource: string | null }
export function EvalsTab({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents/${agent.id}/evals`;
  const { data, error, reload } = useAsync(() => api<{ cases: EvalCase[]; runs: { id: string; agentVersion: number; model: string; passed: number; total: number; createdAt: string }[] }>("GET", base), [base]);
  const [run, setRun] = useState<{ passed: number; total: number; regressions: string[]; results: { caseId: string; question: string; passed: boolean; answer: string; missing: string[]; sourceCited: boolean | null; noMatch: boolean }[] } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  async function add(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); try { await api("POST", base, { question: String(f.get("q")), expectedKeywords: String(f.get("kw")).split(",").map((x) => x.trim()).filter(Boolean), expectedSource: String(f.get("src") || "") || undefined }); (e.target as HTMLFormElement).reset(); void reload(); } catch (x) { setErr((x as Error).message); } }
  return (
    <div className="stack">
      <Panel title="Golden questions" actions={write && <button className="btn btn-primary btn-sm" disabled={busy || !data?.cases.length} onClick={async () => { setBusy(true); setErr(null); try { setRun(await api("POST", `${base}/run`, {})); void reload(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } }}>{busy ? "Running…" : "Run all"}</button>} pad={false}>
        {write && <form className="panel-b form-row" onSubmit={add} style={{ borderBottom: "1px solid var(--border)" }}><input className="input" name="q" placeholder="Question" required /><input className="input" name="kw" placeholder="Expected keywords (comma separated)" /><input className="input" name="src" placeholder="Expected source title (optional)" /><button className="btn btn-ghost">Add</button></form>}
        <Err m={err ?? error} />
        {!data ? <Loading /> : data.cases.length === 0 ? <Empty>Add question/answer expectations, then run them after every instruction or model change to catch regressions.</Empty> : <div className="list">{data.cases.map((c) => <div key={c.id}><div>{c.question}<small>expects: {c.expectedKeywords.join(", ") || "any grounded answer"}{c.expectedSource ? ` · cites “${c.expectedSource}”` : ""}</small></div>{write && <button className="btn btn-danger btn-sm" onClick={async () => { await api("DELETE", `${base}/${c.id}`); void reload(); }}>Delete</button>}</div>)}</div>}
      </Panel>
      {run && <Panel title={`Result: ${run.passed}/${run.total} passed${run.regressions.length ? ` · ${run.regressions.length} regression(s)` : ""}`} pad={false}>
        <table className="table"><thead><tr><th>Question</th><th>Result</th><th>Answer</th></tr></thead><tbody>{run.results.map((r) => <tr key={r.caseId}><td>{r.question}</td><td><Pill tone={r.passed ? "ok" : "bad"}>{r.passed ? "pass" : r.noMatch ? "no match" : r.missing.length ? `missing: ${r.missing.join(", ")}` : r.sourceCited === false ? "wrong source" : "fail"}</Pill>{run.regressions.includes(r.caseId) && <Pill tone="bad">regression</Pill>}</td><td className="hint">{r.answer.slice(0, 160)}</td></tr>)}</tbody></table></Panel>}
      {data && data.runs.length > 0 && <Panel title="Recent runs" pad={false}><div className="list">{data.runs.map((r) => <div key={r.id}><div>v{r.agentVersion} · {r.model}<small>{when(r.createdAt)}</small></div><Pill tone={r.passed === r.total ? "ok" : "warn"}>{r.passed}/{r.total}</Pill></div>)}</div></Panel>}
    </div>
  );
}
