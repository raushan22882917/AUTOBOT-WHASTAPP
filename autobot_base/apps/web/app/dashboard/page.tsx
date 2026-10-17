"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "../_components/icons";
import { Logo } from "../_components/nav";
import { api, canWorkInbox, slugify, type Workspace } from "./api";
import { AgentPage, AgentsList } from "./agents";
import { Analytics } from "./analytics";
import { Channels } from "./channels";
import { Conversations } from "./conversations";
import { Inbox } from "./inbox";
import { Settings } from "./settings";
import { Wizard } from "./wizard";
import { CommandPalette, type Cmd } from "./cmdk";
import { ToastProvider } from "./toast";
import { Err, useHash } from "./ui";

const NAV: [string, string, string][] = [["agents", "Agents", "agents"], ["inbox", "Inbox", "inbox"], ["conversations", "Conversations", "chat"], ["analytics", "Analytics", "chart"], ["channels", "Channels", "plug"], ["settings", "Settings", "settings"]];

export default function Dashboard() {
  const [me, setMe] = useState<{ id: string; email: string } | null>(null);
  const [list, setList] = useState<Workspace[] | null>(null);
  const [wsId, setWsId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parts, go] = useHash();
  const [rail, setRail] = useState(false); const [palette, setPalette] = useState(false); const [openTickets, setOpenTickets] = useState(0); const [agentsLoaded, setAgentsLoaded] = useState(false); const [agentList, setAgentList] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { try { setRail(localStorage.getItem("ab_rail") === "1"); } catch { /* ignore */ } }, []);
  useEffect(() => { const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); } }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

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
    try { const r = await api<{ workspace: { id: string } }>("POST", "/workspaces", { name, slug: String(f.get("slug") || slugify(name)) }); await refresh(r.workspace.id); go("onboarding"); }
    catch (x) { setError((x as Error).message); }
  }
  async function accept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    try { const r = await api<{ workspaceId: string }>("POST", "/invitations/accept", { token: String(new FormData(e.currentTarget).get("token")).trim() }); await refresh(r.workspaceId); }
    catch (x) { setError((x as Error).message); }
  }
  useEffect(() => {
    if (!wsId) return; let alive = true;
    const tick = async () => { try { const [t, a] = await Promise.all([api<{ data: unknown[] }>("GET", `/workspaces/${wsId}/tickets?status=open`), api<{ data: { id: string; name: string }[] }>("GET", `/workspaces/${wsId}/agents?limit=50`)]); if (alive) { setOpenTickets(t.data.length); setAgentList(a.data); setAgentsLoaded(true); } } catch { /* ignore */ } };
    void tick(); const i = setInterval(tick, 30_000); return () => { alive = false; clearInterval(i); };
  }, [wsId]);
  const wizDone = (id: string) => { try { return localStorage.getItem(`ab_wiz_done_${id}`) === "1"; } catch { return true; } };
  useEffect(() => { setAgentsLoaded(false); }, [wsId]);
  useEffect(() => { if (wsId && agentsLoaded && agentList.length === 0 && !wizDone(wsId) && parts.length === 0) go("onboarding"); }, [wsId, agentsLoaded, agentList.length, parts.length]);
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
  const toggleRail = () => setRail((r) => { try { localStorage.setItem("ab_rail", r ? "0" : "1"); } catch { /* ignore */ } return !r; });
  const commands: Cmd[] = [
    ...NAV.map(([k, l, i]) => ({ id: `nav-${k}`, label: l, group: "Go to", icon: i, run: () => go(k) })),
    ...["members", "keys", "webhooks", "secrets", "billing", "privacy", "security", "audit", "leads"].map((t) => ({ id: `set-${t}`, label: `Settings: ${t}`, group: "Settings", icon: "settings", run: () => go(`settings/${t}`) })),
    ...agentList.flatMap((a) => [{ id: `a-${a.id}`, label: `Agent: ${a.name}`, group: "Agents", icon: "agents", run: () => go(`agents/${a.id}/playground`) }, { id: `ak-${a.id}`, label: `${a.name}: Knowledge`, group: "Agents", icon: "book", run: () => go(`agents/${a.id}/knowledge`) }, { id: `ac-${a.id}`, label: `${a.name}: Config`, group: "Agents", icon: "settings", run: () => go(`agents/${a.id}/config`) }]),
    { id: "setup", label: "Open the guided setup", group: "Actions", icon: "sparkle", run: () => go("onboarding") },
    { id: "new-agent", label: "Create a new agent", group: "Actions", icon: "plus", run: () => go("agents") },
    { id: "docs", label: "Open API reference (OpenAPI)", group: "Actions", icon: "code", run: () => window.open("/api/openapi.json", "_blank") },
    { id: "logout", label: "Log out", group: "Actions", icon: "x", run: () => void logout() },
  ];
  return (
    <ToastProvider>
      <div className={`shell${rail ? " rail" : ""}`}>
        <aside className="side">
          <div className="brand"><Logo /><button className="icon-btn2" onClick={toggleRail} aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}><Icon name="panel" size={17} /></button></div>
          <button className="searchbtn" onClick={() => setPalette(true)} aria-label="Open command palette"><Icon name="search" size={16} /><span>Search…</span><span className="kbd">⌘K</span></button>
          <select className="input" aria-label="Workspace" value={ws.id} onChange={(e) => (e.target.value === "__new" ? setWsId(null) : setWsId(e.target.value))}>
            {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            <option value="__new">+ New workspace</option>
          </select>
          <nav aria-label="Workspace">
            {NAV.map(([k, label, icon]) => <button key={k} aria-current={section === k ? "page" : undefined} onClick={() => go(k)} title={label}><Icon name={icon} /><span className="lbl">{label}</span>{k === "inbox" && openTickets > 0 && <span className="count">{openTickets}</span>}</button>)}
          </nav>
          {!wizDone(ws.id) && section !== "onboarding" && <button className="btn btn-accent btn-sm lbl" onClick={() => go("onboarding")}>Guided setup</button>}
          <div className="foot"><span>{me.email}</span><span>Role: {ws.role}{canWorkInbox(ws.role) ? "" : " (read-only inbox)"}</span><button className="btn btn-ghost btn-sm" onClick={logout}>Log out</button></div>
        </aside>
        <main className="main" id="main" style={{ maxWidth: 1240 }}>
          {section === "onboarding" && <Wizard key={ws.id} ws={ws} go={go} onDone={() => { try { localStorage.setItem(`ab_wiz_done_${ws.id}`, "1"); } catch { /* ignore */ } }} />}
          {section === "agents" && (parts[1] ? <AgentPage key={`${ws.id}-${parts[1]}`} ws={ws} id={parts[1]} tab={parts[2] ?? "playground"} go={go} /> : <AgentsList key={ws.id} ws={ws} open={(id) => go(`agents/${id}/playground`)} go={go} />)}
          {section === "inbox" && <Inbox key={ws.id} ws={ws} meId={me.id} />}
          {section === "conversations" && <Conversations key={ws.id} ws={ws} />}
          {section === "analytics" && <Analytics key={ws.id} ws={ws} />}
          {section === "channels" && <Channels key={ws.id} ws={ws} />}
          {section === "settings" && <Settings key={ws.id} ws={ws} meId={me.id} tab={parts[1] ?? "members"} go={go} />}
        </main>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
    </ToastProvider>
  );
}
