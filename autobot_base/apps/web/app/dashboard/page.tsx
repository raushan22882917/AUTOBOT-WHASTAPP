"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Logo } from "../_components/nav";
import { api, canWorkInbox, slugify, type Workspace } from "./api";
import { AgentPage, AgentsList } from "./agents";
import { Analytics } from "./analytics";
import { Channels } from "./channels";
import { Conversations } from "./conversations";
import { Inbox } from "./inbox";
import { Settings } from "./settings";
import { Err, useHash } from "./ui";

const NAV: [string, string][] = [["agents", "Agents"], ["inbox", "Inbox"], ["conversations", "Conversations"], ["analytics", "Analytics"], ["channels", "Channels"], ["settings", "Settings"]];

export default function Dashboard() {
  const [me, setMe] = useState<{ id: string; email: string } | null>(null);
  const [list, setList] = useState<Workspace[] | null>(null);
  const [wsId, setWsId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parts, go] = useHash();

  const refresh = useCallback(async (select?: string) => {
    const [m, w] = await Promise.all([api<{ user: { id: string; email: string } }>("GET", "/me"), api<{ data: Workspace[] }>("GET", "/workspaces")]);
    setMe(m.user); setList(w.data);
    const stored = (() => { try { return localStorage.getItem("ab_ws"); } catch { return null; } })();
    setWsId((cur) => select ?? (cur && w.data.some((x) => x.id === cur) ? cur : stored && w.data.some((x) => x.id === stored) ? stored : (w.data[0]?.id ?? null)));
  }, []);
  useEffect(() => { refresh().catch((e: Error) => setError(e.message)); }, [refresh]);
  useEffect(() => { if (wsId) try { localStorage.setItem("ab_ws", wsId); } catch { /* ignore */ } }, [wsId]);

  async function createWs(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = new FormData(e.currentTarget); const name = String(f.get("name"));
    try { const r = await api<{ workspace: { id: string } }>("POST", "/workspaces", { name, slug: String(f.get("slug") || slugify(name)) }); await refresh(r.workspace.id); go("agents"); }
    catch (x) { setError((x as Error).message); }
  }
  async function accept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    try { const r = await api<{ workspaceId: string }>("POST", "/invitations/accept", { token: String(new FormData(e.currentTarget).get("token")).trim() }); await refresh(r.workspaceId); }
    catch (x) { setError((x as Error).message); }
  }
  async function logout() { await api("POST", "/auth/logout").catch(() => {}); window.location.href = "/"; }

  if (!list || !me) return <div className="auth"><p style={{ color: "var(--muted)" }}>{error ?? "Loading…"}</p></div>;
  const ws = list.find((w) => w.id === wsId);

  if (!ws) {
    return (
      <div className="auth"><div style={{ display: "grid", gap: 16, width: "100%", maxWidth: 420 }}>
        <form className="auth-card" onSubmit={createWs}>
          <Logo /><h1>Create your workspace</h1><p className="sub">A workspace holds your agents, knowledge, channels and team.</p>
          <label className="field">Workspace name<input className="input" name="name" required maxLength={100} placeholder="Acme Inc" /></label>
          <label className="field">URL slug<input className="input" name="slug" pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" placeholder="acme (letters, numbers, dashes)" /></label>
          <Err m={error} />
          <button className="btn btn-primary btn-lg">Create workspace</button>
        </form>
        <form className="auth-card" onSubmit={accept}><h1 style={{ fontSize: 18 }}>Have an invitation?</h1><input className="input" name="token" placeholder="Paste invitation token" required /><button className="btn btn-ghost">Join workspace</button></form>
        <button className="btn btn-ghost" onClick={logout}>Log out</button>
      </div></div>
    );
  }

  const section = parts[0] ?? "agents";
  return (
    <div className="shell">
      <aside className="side">
        <Logo />
        <select className="input" aria-label="Workspace" value={ws.id} onChange={(e) => (e.target.value === "__new" ? setWsId(null) : setWsId(e.target.value))}>
          {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          <option value="__new">+ New workspace</option>
        </select>
        <nav aria-label="Workspace">
          {NAV.filter(([k]) => k !== "inbox" || true).map(([k, label]) => <button key={k} aria-current={section === k ? "page" : undefined} onClick={() => go(k)}>{label}</button>)}
        </nav>
        <div className="foot"><span>{me.email}</span><span>Role: {ws.role}{canWorkInbox(ws.role) ? "" : " (read-only inbox)"}</span><button className="btn btn-ghost btn-sm" onClick={logout}>Log out</button></div>
      </aside>
      <main className="main" id="main" style={{ maxWidth: 1200 }}>
        {section === "agents" && (parts[1] ? <AgentPage key={`${ws.id}-${parts[1]}`} ws={ws} id={parts[1]} tab={parts[2] ?? "playground"} go={go} /> : <AgentsList key={ws.id} ws={ws} open={(id) => go(`agents/${id}/playground`)} />)}
        {section === "inbox" && <Inbox key={ws.id} ws={ws} meId={me.id} />}
        {section === "conversations" && <Conversations key={ws.id} ws={ws} />}
        {section === "analytics" && <Analytics key={ws.id} ws={ws} />}
        {section === "channels" && <Channels key={ws.id} ws={ws} />}
        {section === "settings" && <Settings key={ws.id} ws={ws} meId={me.id} tab={parts[1] ?? "members"} go={go} />}
      </main>
    </div>
  );
}
