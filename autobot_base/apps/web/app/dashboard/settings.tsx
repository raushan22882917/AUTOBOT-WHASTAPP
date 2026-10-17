"use client";
import { useState, type FormEvent } from "react";
import { api, canWorkInbox, isAdmin, ROLES, SCOPES, type Workspace } from "./api";
import { useToast } from "./toast";
import { CopyBtn, Empty, Err, Loading, PageHead, Panel, Pill, Tabs, ago, useAsync, when, fmtPct } from "./ui";

type Tab = "keys" | "members" | "webhooks" | "secrets" | "billing" | "privacy" | "security" | "audit" | "leads";
export function Settings({ ws, meId, tab, go }: { ws: Workspace; meId: string; tab: string; go: (p: string) => void }) {
  const admin = isAdmin(ws.role);
  const tabs: [Tab, string][] = [["members", "Members"], ["keys", "API keys"], ["webhooks", "Webhooks"], ["secrets", "Secrets"], ["billing", "Billing & usage"], ["privacy", "Privacy"], ["security", "My security"], ["audit", "Audit log"], ["leads", "Leads"]];
  const t = (tabs.some(([k]) => k === tab) ? tab : "members") as Tab;
  return (
    <>
      <PageHead title="Settings" sub={ws.name} />
      <Tabs tabs={tabs} value={t} onChange={(k) => go(`settings/${k}`)} />
      {t === "members" && <Members ws={ws} meId={meId} />}
      {t === "keys" && (admin ? <Keys ws={ws} /> : <Empty>Only owners and admins can manage API keys.</Empty>)}
      {t === "webhooks" && (admin ? <Webhooks ws={ws} /> : <Empty>Only owners and admins can manage webhooks.</Empty>)}
      {t === "secrets" && (admin ? <Secrets ws={ws} /> : <Empty>Only owners and admins can manage secrets.</Empty>)}
      {t === "billing" && <Billing ws={ws} />}
      {t === "privacy" && (admin ? <Privacy ws={ws} /> : <Empty>Only owners and admins can change privacy settings.</Empty>)}
      {t === "security" && <Security />}
      {t === "audit" && (admin ? <Audit ws={ws} /> : <Empty>Only owners and admins can view the audit log.</Empty>)}
      {t === "leads" && <Leads ws={ws} />}
    </>
  );
}

function Members({ ws, meId }: { ws: Workspace; meId: string }) {
  const base = `/workspaces/${ws.id}`; const admin = isAdmin(ws.role);
  const { data, error, reload } = useAsync(() => api<{ data: { userId: string; email: string; role: string }[] }>("GET", `${base}/members`), [base]);
  const [err, setErr] = useState<string | null>(null); const [info, setInfo] = useState<string | null>(null);
  async function invite(e: FormEvent<HTMLFormElement>) { e.preventDefault(); setErr(null); setInfo(null); const f = new FormData(e.currentTarget); try { await api("POST", `${base}/invitations`, { email: f.get("email"), role: f.get("role") }); setInfo(`Invitation created for ${String(f.get("email"))}. They accept it with the token that was emailed.`); (e.target as HTMLFormElement).reset(); } catch (x) { setErr((x as Error).message); } }
  return <div className="stack">
    {admin && <Panel title="Invite someone"><form onSubmit={invite} className="form-row"><input className="input" name="email" type="email" placeholder="teammate@company.com" required /><select className="input" name="role" defaultValue="viewer" style={{ maxWidth: 180 }}>{ROLES.filter((r) => r !== "owner").map((r) => <option key={r}>{r}</option>)}</select><button className="btn btn-primary">Send invite</button></form>{info && <p style={{ color: "var(--ok)", fontSize: 13, marginTop: 10 }}>{info}</p>}</Panel>}
    <Err m={err ?? error} />
    <Panel title="Team" pad={false}>{!data ? <Loading /> : <div className="list">{data.data.map((m) => <div key={m.userId}><div>{m.email}{m.userId === meId && <Pill>you</Pill>}</div>{admin ? <div className="row-actions"><select className="input" style={{ width: 150, height: 30 }} value={m.role} aria-label={`Role for ${m.email}`} onChange={async (e) => { setErr(null); try { await api("PATCH", `${base}/members/${m.userId}`, { role: e.target.value }); } catch (x) { setErr((x as Error).message); } void reload(); }}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Remove ${m.email}?`)) { try { await api("DELETE", `${base}/members/${m.userId}`); } catch (x) { setErr((x as Error).message); } void reload(); } }}>Remove</button></div> : <Pill>{m.role}</Pill>}</div>)}</div>}</Panel>
  </div>;
}

function Keys({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}/api-keys`;
  const { data, error, reload } = useAsync(() => api<{ data: { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }[] }>("GET", base), [base]);
  const [created, setCreated] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [scopes, setScopes] = useState<string[]>(["agents:read", "chat:write"]);
  async function create(e: FormEvent<HTMLFormElement>) { e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget); try { setCreated((await api<{ apiKey: { key: string } }>("POST", base, { name: f.get("name"), scopes })).apiKey.key); (e.target as HTMLFormElement).reset(); void reload(); } catch (x) { setErr((x as Error).message); } }
  return <div className="stack">
    {created && <div className="notice"><b>Copy your new key now. It won’t be shown again.</b><div className="secret">{created}</div><div className="row-actions"><CopyBtn text={created} /><button className="btn btn-ghost btn-sm" onClick={() => setCreated(null)}>Done</button></div></div>}
    <Panel title="Create key"><form onSubmit={create} className="stack"><input className="input" name="name" placeholder="Key name, e.g. Production backend" required maxLength={100} /><div className="scopes">{SCOPES.map((s) => <label key={s}><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />{s}</label>)}</div><div><button className="btn btn-primary" disabled={!scopes.length}>Create key</button></div><p className="hint">Use <code>Authorization: Bearer &lt;key&gt;</code>. Docs: <a href="/api/openapi.json" target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>OpenAPI</a>. The same keys authenticate the MCP endpoint (<code>POST /mcp</code>).</p></form></Panel>
    <Err m={err ?? error} />
    <Panel title="Keys" pad={false}>{!data ? <Loading /> : data.data.length === 0 ? <Empty>No keys yet.</Empty> : <div className="list">{data.data.map((k) => <div key={k.id}><div>{k.name} <Pill>ab_live_{k.prefix}…</Pill> {k.revokedAt && <Pill tone="bad">revoked</Pill>}<small>{k.scopes.join(", ")} · {k.lastUsedAt ? `last used ${ago(k.lastUsedAt)}` : "never used"}</small></div>{!k.revokedAt && <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Revoke “${k.name}”?`)) { await api("DELETE", `${base}/${k.id}`); void reload(); } }}>Revoke</button>}</div>)}</div>}</Panel>
  </div>;
}

const EVENTS = ["lead.submitted", "conversation.ended", "handoff.requested", "call.summary", "source.status_changed"];
function Webhooks({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}/webhooks`;
  const { data, error, reload } = useAsync(() => api<{ data: { id: string; url: string; events: string[]; enabled: boolean }[] }>("GET", base), [base]);
  const [secret, setSecret] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [ev, setEv] = useState<string[]>(["lead.submitted", "handoff.requested"]);
  const [log, setLog] = useState<{ id: string; rows: { id: string; event: string; status: string; attempts: number; responseStatus: number | null; error: string | null; createdAt: string }[] } | null>(null);
  return <div className="stack">
    {secret && <div className="notice"><b>Signing secret (shown once)</b><div className="secret">{secret}</div><p className="hint">Verify <code>X-Agentbase-Signature: t=…,v1=…</code> = HMAC-SHA256(secret, &quot;t.body&quot;). Reject timestamps older than 5 minutes.</p><div><button className="btn btn-ghost btn-sm" onClick={() => setSecret(null)}>Done</button></div></div>}
    <Panel title="Add webhook"><form className="stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget); try { setSecret((await api<{ webhook: { secret: string } }>("POST", base, { url: f.get("url"), events: ev })).webhook.secret); (e.target as HTMLFormElement).reset(); void reload(); } catch (x) { setErr((x as Error).message); } }}><input className="input" name="url" type="url" placeholder="https://example.com/hooks/agentbase" required /><div className="scopes">{EVENTS.map((s) => <label key={s}><input type="checkbox" checked={ev.includes(s)} onChange={(e) => setEv(e.target.checked ? [...ev, s] : ev.filter((x) => x !== s))} />{s}</label>)}</div><div><button className="btn btn-primary" disabled={!ev.length}>Create webhook</button></div></form></Panel>
    <Err m={err ?? error} />
    <Panel title="Webhooks" pad={false}>{!data ? <Loading /> : data.data.length === 0 ? <Empty>No webhooks. Deliveries are signed, retried with backoff, logged and replayable.</Empty> : <div className="list">{data.data.map((w) => <div key={w.id}><div>{w.url} {!w.enabled && <Pill tone="bad">disabled</Pill>}<small>{w.events.join(", ")}</small></div><div className="row-actions"><button className="btn btn-ghost btn-sm" onClick={async () => { const r = await api<{ result: string }>("POST", `${base}/${w.id}/test`); setErr(`Test delivery: ${r.result}`); setLog({ id: w.id, rows: (await api<{ data: never[] }>("GET", `${base}/${w.id}/deliveries`)).data }); }}>Test</button><button className="btn btn-ghost btn-sm" onClick={async () => setLog({ id: w.id, rows: (await api<{ data: never[] }>("GET", `${base}/${w.id}/deliveries`)).data })}>Deliveries</button><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm("Delete webhook?")) { await api("DELETE", `${base}/${w.id}`); void reload(); } }}>Delete</button></div></div>)}</div>}</Panel>
    {log && <Panel title="Delivery log" pad={false}>{log.rows.length === 0 ? <Empty>No deliveries yet.</Empty> : <table className="table"><tbody>{log.rows.map((d) => <tr key={d.id}><td>{d.event}</td><td><Pill tone={d.status === "success" ? "ok" : d.status === "failed" ? "bad" : "warn"}>{d.status}</Pill></td><td>{d.attempts} attempt(s) {d.responseStatus ?? ""}</td><td className="hint">{d.error}</td><td style={{ textAlign: "right" }}>{d.status !== "success" && <button className="btn btn-ghost btn-sm" onClick={async () => { await api("POST", `${base}/deliveries/${d.id}/replay`); setLog({ id: log.id, rows: (await api<{ data: never[] }>("GET", `${base}/${log.id}/deliveries`)).data }); }}>Replay</button>}</td></tr>)}</tbody></table>}</Panel>}
  </div>;
}

function Secrets({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}/secrets`;
  const { data, error, reload } = useAsync(() => api<{ data: { name: string; createdAt: string }[] }>("GET", base), [base]); const [err, setErr] = useState<string | null>(null);
  return <div className="stack">
    <Panel title="Add or replace a secret"><form className="form-row" onSubmit={async (e) => { e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget); try { await api("POST", base, { name: f.get("name"), value: f.get("value") }); (e.target as HTMLFormElement).reset(); void reload(); } catch (x) { setErr((x as Error).message); } }}><input className="input" name="name" placeholder="NAME_IN_CAPS" pattern="[A-Z][A-Z0-9_]{1,63}" required /><input className="input" name="value" type="password" placeholder="Value (write-only)" required autoComplete="off" /><button className="btn btn-primary">Save</button></form><p className="hint" style={{ marginTop: 10 }}>Secrets are envelope-encrypted, never shown again, never sent to the model, and referenced by name from actions and channels.</p></Panel>
    <Err m={err ?? error} />
    <Panel title="Secrets" pad={false}>{!data ? <Loading /> : data.data.length === 0 ? <Empty>No secrets.</Empty> : <div className="list">{data.data.map((s) => <div key={s.name}><div><code>{s.name}</code><small>added {ago(s.createdAt)}</small></div><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete ${s.name}? Actions using it will fail.`)) { await api("DELETE", `${base}/${s.name}`); void reload(); } }}>Delete</button></div>)}</div>}</Panel>
  </div>;
}

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const withGst = (paise: number) => Math.round(paise * 1.18);

function Billing({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}`; const admin = isAdmin(ws.role);
  const b = useAsync(() => api<{ plan: string; status: string; limits: Record<string, number | boolean>; credits: { used: number; limit: number; spend_cap: number | null }; credits_purchased: number; billing_configured: boolean; providers: { stripe: boolean; razorpay: boolean }; prices_inr: { standard: number; pro: number; gst_rate: number; packs: { key: string; credits: number; price: number }[] } }>("GET", `${base}/billing`), [base]);
  const u = useAsync(() => api<{ month: { credits: number; input_tokens: number; output_tokens: number; turns: number } }>("GET", `${base}/usage`), [base]);
  const det = useAsync(() => (admin ? api<{ legal_name: string | null; gstin: string | null; address: string | null; state_code: string | null; states: Record<string, string> }>("GET", `${base}/billing/details`) : Promise.resolve(null)), [base]);
  const inv = useAsync(() => (admin ? api<{ data: { id: string; number: string; description: string; total: string; created_at: string }[] }>("GET", `${base}/billing/invoices`) : Promise.resolve(null)), [base]);
  const toast = useToast(); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  if (!b.data) return <Loading />;
  const d = b.data; const pct = Math.min(100, Math.round((d.credits.used / Math.max(1, d.credits.limit)) * 100));
  const pay = async (path: string, body: object) => { setErr(null); try { window.location.href = (await api<{ url: string }>("POST", `${base}/billing/razorpay/${path}`, body)).url; } catch (x) { setErr((x as Error).message); } };
  const needsDetails = !det.data?.legal_name;
  const plans = [{ key: "standard", name: "Standard", price: d.prices_inr.standard, credits: 4000, seats: 5 }, { key: "pro", name: "Pro", price: d.prices_inr.pro, credits: 20000, seats: 25 }];
  return <div className="stack">
    <Err m={err} />{msg && <Pill tone="ok">{msg}</Pill>}
    <Panel title={<>Plan <Pill tone="ok">{d.plan}</Pill> {d.status !== "active" && <Pill tone="bad">{d.status}</Pill>}</>}>
      <div style={{ background: "#000", border: "1px solid var(--border)", borderRadius: 8, height: 12, overflow: "hidden" }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${pct}%`, height: "100%", background: pct > 90 ? "var(--danger)" : pct > 80 ? "#f59e0b" : "#fff" }} /></div>
      <p className="hint" style={{ marginTop: 8 }}>{d.credits.used.toLocaleString("en-IN")} of {d.credits.limit.toLocaleString("en-IN")} credits used this month{d.credits_purchased ? ` (includes ${d.credits_purchased.toLocaleString("en-IN")} purchased, non-expiring)` : ""}. Chat stops at the limit; you get a warning at 80%.</p>
    </Panel>
    {admin && <Panel title="GST billing details">
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); setMsg(null); const f = new FormData(e.currentTarget); try { await api("PATCH", `${base}/billing/details`, { legal_name: f.get("legal"), gstin: String(f.get("gstin") || ""), address: f.get("address"), ...(f.get("gstin") ? {} : { state_code: f.get("state") }) }); setMsg("Billing details saved"); toast.ok("Billing details saved"); void det.reload(); } catch (x) { setErr((x as Error).message); } }}>
        <div className="grid2"><label className="field">Legal / business name<input className="input" name="legal" defaultValue={det.data?.legal_name ?? ""} required /></label><label className="field">GSTIN (optional)<input className="input" name="gstin" defaultValue={det.data?.gstin ?? ""} placeholder="27AAPFU0939F1ZV" pattern="[0-9A-Za-z]{15}" /></label></div>
        <label className="field">Billing address<textarea className="input" name="address" defaultValue={det.data?.address ?? ""} required style={{ minHeight: 70 }} /></label>
        <label className="field">State (needed if you have no GSTIN)<select className="input" name="state" defaultValue={det.data?.state_code ?? ""}><option value="">Select state…</option>{Object.entries(det.data?.states ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div><button className="btn btn-primary">Save details</button></div>
        <p className="hint">Used to issue GST tax invoices: CGST + SGST within the same state as the seller, IGST otherwise.</p>
      </form>
    </Panel>}
    {admin && d.providers.razorpay && <Panel title="Upgrade (INR, via Razorpay: UPI, cards, netbanking, wallets)">
      <div className="grid2">{plans.map((p) => <div key={p.key} className="stat" style={{ display: "grid", gap: 6 }}><b>{inr(p.price)}<span style={{ fontSize: 13, color: "var(--muted)" }}> /month + 18% GST</span></b><span>{p.name}: {p.credits.toLocaleString("en-IN")} credits, {p.seats} seats</span><span className="hint">You pay {inr(withGst(p.price))} per month</span><div><button className="btn btn-primary btn-sm" disabled={needsDetails || d.plan === p.key} onClick={() => pay("subscribe", { plan: p.key })}>{d.plan === p.key ? "Current plan" : `Subscribe to ${p.name}`}</button></div></div>)}</div>
      {needsDetails && <p className="hint" style={{ marginTop: 10 }}>Add your billing details above first.</p>}
    </Panel>}
    {admin && d.providers.razorpay && <Panel title="Buy credits (never expire)">
      <div className="grid2">{d.prices_inr.packs.map((p) => <div key={p.key} className="stat" style={{ display: "grid", gap: 6 }}><b>{p.credits.toLocaleString("en-IN")} credits</b><span>{inr(p.price)} + 18% GST = {inr(withGst(p.price))}</span><div><button className="btn btn-ghost btn-sm" disabled={needsDetails} onClick={() => pay("topup", { pack: p.key })}>Buy with Razorpay</button></div></div>)}</div>
    </Panel>}
    {admin && !d.providers.razorpay && <Panel title="Payments"><p className="hint">Razorpay isn’t configured on this deployment (set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and the plan IDs).</p></Panel>}
    {admin && <Panel title="Spend cap"><form className="form-row" onSubmit={async (e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("cap") ?? "").trim(); try { await api("PATCH", `${base}/billing/spend-cap`, { credits: v ? Number(v) : null }); void b.reload(); } catch (x) { setErr((x as Error).message); } }}><input className="input" name="cap" type="number" min={0} defaultValue={d.credits.spend_cap ?? ""} placeholder="No cap" style={{ maxWidth: 200 }} /><button className="btn btn-ghost">Set monthly cap (credits)</button></form></Panel>}
    {admin && <Panel title="GST invoices" pad={false}>{!inv.data ? <Loading /> : inv.data.data.length === 0 ? <Empty>No invoices yet.</Empty> : <table className="table"><tbody>{inv.data.data.map((i) => <tr key={i.id}><td>{i.number}</td><td>{i.description}</td><td>{i.total}</td><td>{new Date(i.created_at).toLocaleDateString("en-IN")}</td><td style={{ textAlign: "right" }}><a className="btn btn-ghost btn-sm" href={`/api/v1${base}/billing/invoices/${i.id}/html`} target="_blank" rel="noreferrer">View / print</a></td></tr>)}</tbody></table>}</Panel>}
    {u.data && <div className="grid4"><div className="stat"><b>{u.data.month.turns.toLocaleString("en-IN")}</b><span>Answers this month</span></div><div className="stat"><b>{u.data.month.credits}</b><span>Credits</span></div><div className="stat"><b>{u.data.month.input_tokens.toLocaleString("en-IN")}</b><span>Input tokens</span></div><div className="stat"><b>{u.data.month.output_tokens.toLocaleString("en-IN")}</b><span>Output tokens</span></div></div>}
  </div>;
}

function Privacy({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}`;
  const p = useAsync(() => api<{ retention_days: number | null; redact_storage: boolean; redact_model: boolean; hipaa_mode: boolean }>("GET", `${base}/privacy`), [base]); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const save = async (body: object) => { setErr(null); try { await api("PATCH", `${base}/privacy`, body); setMsg("Saved"); void p.reload(); } catch (x) { setErr((x as Error).message); } };
  const [cid, setCid] = useState(""); const [receipt, setReceipt] = useState<string | null>(null);
  if (!p.data) return <Loading />; const d = p.data;
  return <div className="stack">
    <Err m={err} /> {msg && <Pill tone="ok">{msg}</Pill>}
    <Panel title="Data handling">
      <div className="stack">
        <form className="form-row" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("days") ?? "").trim(); void save({ retention_days: v ? Number(v) : null }); }}><label className="field" style={{ minWidth: 240 }}>Delete conversations after (days)<input className="input" name="days" type="number" min={1} max={3650} defaultValue={d.retention_days ?? ""} placeholder="Keep forever" /></label><button className="btn btn-ghost" style={{ alignSelf: "end" }}>Save retention</button></form>
        <label className="chk"><input type="checkbox" checked={d.redact_storage} onChange={(e) => void save({ redact_storage: e.target.checked })} /> Redact PII (emails, phones, cards, SSNs) before storing messages</label>
        <label className="chk"><input type="checkbox" checked={d.redact_model} onChange={(e) => void save({ redact_model: e.target.checked })} /> Redact PII before sending text to model vendors</label>
        <label className="chk"><input type="checkbox" checked={d.hipaa_mode} onChange={(e) => { if (!e.target.checked || confirm("HIPAA mode forces redaction and only allows your own custom model endpoint. Agents on other models will stop answering.")) void save({ hipaa_mode: e.target.checked }); }} /> HIPAA mode (customer-controlled model endpoint only)</label>
        <p className="hint">Redaction is pattern-based and best-effort. Customer data is never used by Agentbase to train models. A BAA with your hosting and model vendors is your responsibility.</p>
      </div>
    </Panel>
    <Panel title="Export & erasure (GDPR)">
      <div className="stack">
        <div className="row-actions"><button className="btn btn-ghost" onClick={async () => { const r = await fetch(`/api/v1${base}/export`, { method: "POST" }); const blob = await r.blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "workspace-export.json"; a.click(); }}>Export workspace (JSON)</button></div>
        <form className="form-row" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { const r = await api<{ verified: boolean; receipt_id: string }>("DELETE", `${base}/contacts/${cid.trim()}`); setReceipt(`Deleted. Verified: ${r.verified}. Receipt ${r.receipt_id}`); setCid(""); } catch (x) { setErr((x as Error).message); } }}><input className="input" value={cid} onChange={(e) => setCid(e.target.value)} placeholder="Contact ID to erase (UUID)" pattern="[0-9a-fA-F-]{36}" required /><button className="btn btn-danger">Erase contact</button></form>
        {receipt && <div className="notice">{receipt}</div>}
        {ws.role === "owner" && <form className="form-row" onSubmit={async (e) => { e.preventDefault(); const slug = String(new FormData(e.currentTarget).get("slug")); if (!confirm("Permanently delete this workspace and ALL its data? This cannot be undone.")) return; try { await api("DELETE", base, { confirm_slug: slug }); window.location.href = "/dashboard"; } catch (x) { setErr((x as Error).message); } }}><input className="input" name="slug" placeholder={`Type “${ws.slug}” to delete the workspace`} required /><button className="btn btn-danger">Delete workspace</button></form>}
        <p className="hint">Backups retain deleted data until they expire (see your retention policy). Deletion returns a receipt containing only hashed identifiers.</p>
      </div>
    </Panel>
  </div>;
}

function Security() {
  const me = useAsync(() => api<{ user: { email: string } }>("GET", "/me"), []); const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null); const [codes, setCodes] = useState<string[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const sessions = useAsync(() => api<{ data: { id: string; ip: string | null; userAgent: string | null; createdAt: string; current: boolean }[] }>("GET", "/auth/sessions"), []);
  return <div className="stack">
    <Err m={err} />
    <Panel title="Two-factor authentication (TOTP)">
      {codes ? <div className="notice"><b>2FA enabled. Save these backup codes now (each works once):</b><pre className="code">{codes.join("\n")}</pre><button className="btn btn-ghost btn-sm" onClick={() => setCodes(null)}>I saved them</button></div>
        : setup ? <form className="stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { setCodes((await api<{ backup_codes: string[] }>("POST", "/auth/mfa/enable", { code: new FormData(e.currentTarget).get("code") })).backup_codes); setSetup(null); } catch (x) { setErr((x as Error).message); } }}><p className="hint">Add this key to your authenticator app (Google Authenticator, 1Password, Authy…):</p><div className="secret">{setup.secret}</div><div className="row-actions"><CopyBtn text={setup.secret} /><CopyBtn text={setup.otpauth_url} label="Copy otpauth URL" /></div><div className="form-row"><input className="input" name="code" placeholder="6-digit code" pattern="\d{6}" required style={{ maxWidth: 180 }} /><button className="btn btn-primary">Enable</button></div></form>
        : <div className="stack"><p className="hint">Protect {me.data?.user.email} with an authenticator app. Disabling requires your password and a code.</p><div className="row-actions"><button className="btn btn-primary" onClick={async () => { try { setSetup(await api("POST", "/auth/mfa/setup")); } catch (x) { setErr((x as Error).message); } }}>Set up 2FA</button><button className="btn btn-ghost" onClick={async () => { const password = prompt("Password"); const code = prompt("Authenticator or backup code"); if (!password || !code) return; try { await api("POST", "/auth/mfa/disable", { password, code }); setErr("2FA disabled."); } catch (x) { setErr((x as Error).message); } }}>Disable 2FA</button></div></div>}
    </Panel>
    <Panel title="Active sessions" pad={false}>{!sessions.data ? <Loading /> : <div className="list">{sessions.data.data.map((s) => <div key={s.id}><div>{s.userAgent?.slice(0, 60) ?? "Unknown device"} {s.current && <Pill tone="ok">this session</Pill>}<small>{s.ip} · {when(s.createdAt)}</small></div>{!s.current && <button className="btn btn-danger btn-sm" onClick={async () => { await api("DELETE", `/auth/sessions/${s.id}`); void sessions.reload(); }}>Revoke</button>}</div>)}</div>}</Panel>
  </div>;
}

function Audit({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}`;
  const a = useAsync(() => api<{ data: { id: string; action: string; target: string | null; createdAt: string; actorApiKeyId: string | null }[] }>("GET", `${base}/audit-logs`), [base]);
  const c = useAsync(() => api<{ data: { id: string; actionName: string; status: string; error: string | null; durationMs: number | null; createdAt: string }[] }>("GET", `${base}/action-calls`), [base]);
  return <div className="stack">
    <Panel title="Security events (append-only)" pad={false}>{!a.data ? <Loading /> : a.data.data.length === 0 ? <Empty>No events.</Empty> : <div className="list">{a.data.data.map((l) => <div key={l.id}><div><code>{l.action}</code><small>{l.target ?? ""} · {l.actorApiKeyId ? "API key" : "user"}</small></div><small>{when(l.createdAt)}</small></div>)}</div>}</Panel>
    <Panel title="Action calls" pad={false}>{!c.data ? <Loading /> : c.data.data.length === 0 ? <Empty>No action calls yet.</Empty> : <table className="table"><tbody>{c.data.data.map((x) => <tr key={x.id}><td><code>{x.actionName}</code></td><td><Pill tone={x.status === "ok" ? "ok" : x.status === "pending_confirmation" ? "warn" : "bad"}>{x.status}</Pill></td><td className="hint">{x.error}</td><td>{x.durationMs ?? "—"} ms</td><td>{ago(x.createdAt)}</td></tr>)}</tbody></table>}</Panel>
  </div>;
}

function Leads({ ws }: { ws: Workspace }) {
  const l = useAsync(() => api<{ data: { id: string; email: string | null; name: string | null; phone: string | null; createdAt: string }[] }>("GET", `/workspaces/${ws.id}/leads`), [ws.id]);
  return <Panel title="Captured leads" pad={false}>{!l.data ? <Loading /> : l.data.data.length === 0 ? <Empty>No leads yet. Add the “collect_lead” action to an agent.</Empty> : <table className="table"><thead><tr><th>Email</th><th>Name</th><th>Phone</th><th>When</th></tr></thead><tbody>{l.data.data.map((x) => <tr key={x.id}><td>{x.email}</td><td>{x.name}</td><td>{x.phone}</td><td>{ago(x.createdAt)}</td></tr>)}</tbody></table>}</Panel>;
}
void canWorkInbox; void fmtPct;
