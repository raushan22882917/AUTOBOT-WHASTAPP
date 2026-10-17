"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, canWriteAgents, isAdmin, ROLES, SCOPES, type Role, type Workspace } from "./api";

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); fn().then(setData).catch((e: Error) => setError(e.message)); }, deps);
  useEffect(load, [load]);
  return { data, error, reload: load };
}

const ago = (d: string) => new Date(d).toLocaleString();
const Err = ({ m }: { m: string | null }) => (m ? <p role="alert" className="err" style={{ marginTop: 10 }}>{m}</p> : null);

interface Agent { id: string; name: string; instructions: string; updatedAt: string }

export function AgentsView({ ws }: { ws: Workspace }) {
  const write = canWriteAgents(ws.role);
  const [items, setItems] = useState<Agent[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const base = `/workspaces/${ws.id}/agents`;

  const load = useCallback(async (c?: string) => {
    try {
      const r = await api<{ data: Agent[]; next_cursor: string | null }>("GET", `${base}?limit=20${c ? `&cursor=${c}` : ""}`);
      setItems((prev) => (c && prev ? [...prev, ...r.data] : r.data)); setCursor(r.next_cursor);
    } catch (e) { setError((e as Error).message); }
  }, [base]);
  useEffect(() => { setItems(null); void load(); }, [load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = new FormData(e.currentTarget);
    try { await api("POST", base, { name: f.get("name"), instructions: f.get("instructions") ?? "" }); (e.target as HTMLFormElement).reset(); await load(); }
    catch (err) { setError((err as Error).message); }
  }
  async function save(a: Agent, e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    try { await api("PATCH", `${base}/${a.id}`, { name: f.get("name"), instructions: f.get("instructions") }); setEditing(null); await load(); }
    catch (err) { setError((err as Error).message); }
  }
  async function del(a: Agent) {
    if (!confirm(`Delete “${a.name}”?`)) return;
    try { await api("DELETE", `${base}/${a.id}`); await load(); } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <div className="page-h"><div><h1>Agents</h1><p>Create and configure the agents in {ws.name}.</p></div></div>
      {write && (
        <form className="panel" onSubmit={create}>
          <div className="panel-h">New agent</div>
          <div className="panel-b" style={{ display: "grid", gap: 10 }}>
            <input className="input" name="name" placeholder="Name, e.g. Support agent" required maxLength={100} />
            <textarea className="input" name="instructions" placeholder="Instructions: how should this agent behave?" maxLength={20000} />
            <div><button className="btn btn-primary">Create agent</button></div>
          </div>
        </form>
      )}
      <Err m={error} />
      <div className="panel">
        <div className="panel-h">All agents</div>
        {!items ? <div className="empty">Loading…</div> : items.length === 0 ? <div className="empty">No agents yet.{write ? " Create your first one above." : ""}</div> : (
          <div className="list">
            {items.map((a) => editing === a.id ? (
              <form key={a.id} onSubmit={(e) => save(a, e)} style={{ display: "grid", gap: 10 }}>
                <input className="input" name="name" defaultValue={a.name} required maxLength={100} />
                <textarea className="input" name="instructions" defaultValue={a.instructions} maxLength={20000} />
                <div className="form-row"><button className="btn btn-primary btn-sm">Save</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button></div>
              </form>
            ) : (
              <div key={a.id}>
                <div><div>{a.name}</div><small>Updated {ago(a.updatedAt)}{a.instructions ? ` · ${a.instructions.slice(0, 80)}${a.instructions.length > 80 ? "…" : ""}` : ""}</small></div>
                {write && <div className="form-row" style={{ flex: "none" }}><button className="btn btn-ghost btn-sm" onClick={() => setEditing(a.id)}>Edit</button><button className="btn btn-danger btn-sm" onClick={() => del(a)}>Delete</button></div>}
              </div>
            ))}
          </div>
        )}
        {cursor && <div className="panel-b"><button className="btn btn-ghost btn-sm" onClick={() => load(cursor)}>Load more</button></div>}
      </div>
    </>
  );
}

interface Key { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }

export function KeysView({ ws }: { ws: Workspace }) {
  const base = `/workspaces/${ws.id}/api-keys`;
  const { data, error, reload } = useAsync(() => api<{ data: Key[] }>("GET", base), [base]);
  const [created, setCreated] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scopes, setScopes] = useState<string[]>(["agents:read"]);

  if (!isAdmin(ws.role)) return <div className="empty">Only owners and admins can manage API keys.</div>;

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    const f = new FormData(e.currentTarget);
    try {
      const r = await api<{ apiKey: { key: string } }>("POST", base, { name: f.get("name"), scopes });
      setCreated(r.apiKey.key); (e.target as HTMLFormElement).reset(); reload();
    } catch (x) { setErr((x as Error).message); }
  }
  async function revoke(k: Key) {
    if (!confirm(`Revoke “${k.name}”? Requests using it will stop working.`)) return;
    try { await api("DELETE", `${base}/${k.id}`); reload(); } catch (x) { setErr((x as Error).message); }
  }

  return (
    <>
      <div className="page-h"><div><h1>API keys</h1><p>Authenticate with <code>Authorization: Bearer &lt;key&gt;</code>. Keys are shown once.</p></div></div>
      {created && (
        <div className="notice"><b>Copy your new key now. It won’t be shown again.</b><div className="secret">{created}</div>
          <div><button className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard.writeText(created); }}>Copy</button> <button className="btn btn-ghost btn-sm" onClick={() => setCreated(null)}>Done</button></div></div>
      )}
      <form className="panel" onSubmit={create}>
        <div className="panel-h">Create key</div>
        <div className="panel-b" style={{ display: "grid", gap: 12 }}>
          <input className="input" name="name" placeholder="Key name, e.g. Production backend" required maxLength={100} />
          <div className="scopes">{SCOPES.map((s) => <label key={s}><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />{s}</label>)}</div>
          <div><button className="btn btn-primary" disabled={scopes.length === 0}>Create key</button></div>
        </div>
      </form>
      <Err m={err ?? error} />
      <div className="panel">
        <div className="panel-h">Keys</div>
        {!data ? <div className="empty">Loading…</div> : data.data.length === 0 ? <div className="empty">No keys yet.</div> : (
          <div className="list">{data.data.map((k) => (
            <div key={k.id}>
              <div><div>{k.name} <span className="pill">ab_live_{k.prefix}…</span> {k.revokedAt && <span className="pill">revoked</span>}</div>
                <small>{k.scopes.join(", ")} · created {ago(k.createdAt)} · {k.lastUsedAt ? `last used ${ago(k.lastUsedAt)}` : "never used"}</small></div>
              {!k.revokedAt && <button className="btn btn-danger btn-sm" onClick={() => revoke(k)}>Revoke</button>}
            </div>))}</div>
        )}
      </div>
    </>
  );
}

interface Member { userId: string; email: string; role: Role }

export function MembersView({ ws, meId }: { ws: Workspace; meId: string }) {
  const base = `/workspaces/${ws.id}`;
  const { data, error, reload } = useAsync(() => api<{ data: Member[] }>("GET", `${base}/members`), [base]);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const admin = isAdmin(ws.role);

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); setInfo(null);
    const f = new FormData(e.currentTarget);
    try { await api("POST", `${base}/invitations`, { email: f.get("email"), role: f.get("role") }); setInfo(`Invitation created for ${String(f.get("email"))}.`); (e.target as HTMLFormElement).reset(); }
    catch (x) { setErr((x as Error).message); }
  }
  async function setRole(m: Member, role: string) {
    setErr(null);
    try { await api("PATCH", `${base}/members/${m.userId}`, { role }); reload(); } catch (x) { setErr((x as Error).message); reload(); }
  }
  async function remove(m: Member) {
    if (!confirm(`Remove ${m.email}?`)) return;
    try { await api("DELETE", `${base}/members/${m.userId}`); reload(); } catch (x) { setErr((x as Error).message); }
  }

  return (
    <>
      <div className="page-h"><div><h1>Members</h1><p>People with access to {ws.name}.</p></div></div>
      {admin && (
        <form className="panel" onSubmit={invite}>
          <div className="panel-h">Invite someone</div>
          <div className="panel-b"><div className="form-row">
            <input className="input" name="email" type="email" placeholder="teammate@company.com" required />
            <select className="input" name="role" defaultValue="viewer" style={{ maxWidth: 180 }}>{ROLES.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{r}</option>)}</select>
            <button className="btn btn-primary">Send invite</button></div>
            {info && <p style={{ color: "var(--ok)", fontSize: 13, marginTop: 10 }}>{info}</p>}
          </div>
        </form>
      )}
      <Err m={err ?? error} />
      <div className="panel">
        <div className="panel-h">Team</div>
        {!data ? <div className="empty">Loading…</div> : (
          <div className="list">{data.data.map((m) => (
            <div key={m.userId}>
              <div>{m.email}{m.userId === meId && <span className="pill" style={{ marginLeft: 8 }}>you</span>}</div>
              {admin ? (
                <div className="form-row" style={{ flex: "none" }}>
                  <select className="input" value={m.role} onChange={(e) => setRole(m, e.target.value)} aria-label={`Role for ${m.email}`} style={{ width: 150, height: 30 }}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
                  <button className="btn btn-danger btn-sm" onClick={() => remove(m)}>Remove</button>
                </div>
              ) : <span className="pill">{m.role}</span>}
            </div>))}</div>
        )}
      </div>
    </>
  );
}

interface Log { id: string; action: string; target: string | null; createdAt: string; actorUserId: string | null; actorApiKeyId: string | null }

export function AuditView({ ws }: { ws: Workspace }) {
  const { data, error } = useAsync(() => api<{ data: Log[] }>("GET", `/workspaces/${ws.id}/audit-logs`), [ws.id]);
  if (!isAdmin(ws.role)) return <div className="empty">Only owners and admins can view the audit log.</div>;
  return (
    <>
      <div className="page-h"><div><h1>Audit log</h1><p>Security-relevant activity. This log is append-only.</p></div></div>
      <Err m={error} />
      <div className="panel">
        {!data ? <div className="empty">Loading…</div> : data.data.length === 0 ? <div className="empty">No events yet.</div> : (
          <div className="list">{data.data.map((l) => (
            <div key={l.id}><div><code>{l.action}</code><small>{l.target ?? ""} · {l.actorApiKeyId ? "API key" : "user"}</small></div><small>{ago(l.createdAt)}</small></div>))}</div>
        )}
      </div>
    </>
  );
}
