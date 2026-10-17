"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Logo } from "../_components/nav";
import { api, slugify, type Workspace } from "./api";
import { AgentsView, AuditView, KeysView, MembersView } from "./views";

type Tab = "agents" | "keys" | "members" | "audit";
const TABS: [Tab, string][] = [["agents", "Agents"], ["keys", "API keys"], ["members", "Members"], ["audit", "Audit log"]];

export default function Dashboard() {
  const [me, setMe] = useState<{ id: string; email: string } | null>(null);
  const [list, setList] = useState<Workspace[] | null>(null);
  const [wsId, setWsId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("agents");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (select?: string) => {
    const [m, w] = await Promise.all([api<{ user: { id: string; email: string } }>("GET", "/me"), api<{ data: Workspace[] }>("GET", "/workspaces")]);
    setMe(m.user); setList(w.data);
    setWsId((cur) => select ?? (cur && w.data.some((x) => x.id === cur) ? cur : localStorage.getItem("ab_ws") && w.data.some((x) => x.id === localStorage.getItem("ab_ws")) ? localStorage.getItem("ab_ws") : (w.data[0]?.id ?? null)));
  }, []);
  useEffect(() => { refresh().catch((e: Error) => setError(e.message)); }, [refresh]);
  useEffect(() => { if (wsId) localStorage.setItem("ab_ws", wsId); }, [wsId]);

  async function createWs(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = new FormData(e.currentTarget); const name = String(f.get("name"));
    try { const r = await api<{ workspace: { id: string } }>("POST", "/workspaces", { name, slug: String(f.get("slug") || slugify(name)) }); await refresh(r.workspace.id); }
    catch (x) { setError((x as Error).message); }
  }
  async function accept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = new FormData(e.currentTarget);
    try { const r = await api<{ workspaceId: string }>("POST", "/invitations/accept", { token: String(f.get("token")).trim() }); await refresh(r.workspaceId); }
    catch (x) { setError((x as Error).message); }
  }
  async function logout() { await api("POST", "/auth/logout").catch(() => {}); window.location.href = "/"; }

  if (!list || !me) return <div className="auth"><p style={{ color: "var(--muted)" }}>{error ?? "Loading…"}</p></div>;
  const ws = list.find((w) => w.id === wsId);

  if (!ws) {
    return (
      <div className="auth">
        <div style={{ display: "grid", gap: 16, width: "100%", maxWidth: 420 }}>
          <form className="auth-card" onSubmit={createWs}>
            <Logo /><h1>Create your workspace</h1><p className="sub">A workspace holds your agents, keys and team.</p>
            <label className="field">Workspace name<input className="input" name="name" required maxLength={100} placeholder="Acme Inc" /></label>
            <label className="field">URL slug<input className="input" name="slug" pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" placeholder="acme (letters, numbers, dashes)" /></label>
            {error && <p role="alert" className="err">{error}</p>}
            <button className="btn btn-primary btn-lg">Create workspace</button>
          </form>
          <form className="auth-card" onSubmit={accept}>
            <h1 style={{ fontSize: 18 }}>Have an invitation?</h1>
            <input className="input" name="token" placeholder="Paste invitation token" required />
            <button className="btn btn-ghost">Join workspace</button>
          </form>
          <button className="btn btn-ghost" onClick={logout}>Log out</button>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="side">
        <Logo />
        <div>
          <select className="input" aria-label="Workspace" value={ws.id} onChange={(e) => e.target.value === "__new" ? setWsId(null) : setWsId(e.target.value)}>
            {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            <option value="__new">+ New workspace</option>
          </select>
        </div>
        <nav aria-label="Workspace">
          {TABS.map(([k, label]) => <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{label}</button>)}
        </nav>
        <div className="foot"><span>{me.email}</span><span>Role: {ws.role}</span><button className="btn btn-ghost btn-sm" onClick={logout}>Log out</button></div>
      </aside>
      <main className="main" id="main">
        {tab === "agents" && <AgentsView key={ws.id} ws={ws} />}
        {tab === "keys" && <KeysView key={ws.id} ws={ws} />}
        {tab === "members" && <MembersView key={ws.id} ws={ws} meId={me.id} />}
        {tab === "audit" && <AuditView key={ws.id} ws={ws} />}
      </main>
    </div>
  );
}
