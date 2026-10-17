"use client";
import { useEffect, useState } from "react";
import { Icon } from "../_components/icons";
import { api, type Agent, type Workspace } from "./api";

interface Step { key: string; title: string; hint: string; done: boolean; href?: string; cta: string }

/** Guided first-run checklist derived from real workspace state (agent, knowledge, a test chat, embed viewed, a teammate). */
export function Onboarding({ ws, agents, go }: { ws: Workspace; agents: Agent[]; go: (p: string) => void }) {
  const key = `ab_onb_${ws.id}`;
  const [steps, setSteps] = useState<Step[] | null>(null); const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try { setHidden(localStorage.getItem(key) === "hidden"); } catch { setHidden(false); }
    let alive = true;
    (async () => {
      const base = `/workspaces/${ws.id}`; const first = agents[0];
      const [src, conv, mem] = await Promise.all([
        first ? api<{ data: unknown[] }>("GET", `${base}/agents/${first.id}/sources`).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
        api<{ data: unknown[] }>("GET", `${base}/conversations?limit=1`).catch(() => ({ data: [] })),
        api<{ data: unknown[] }>("GET", `${base}/members`).catch(() => ({ data: [] })),
      ]);
      let embedded = false; try { embedded = localStorage.getItem(`ab_embed_${ws.id}`) === "1"; } catch { /* ignore */ }
      if (!alive) return;
      setSteps([
        { key: "agent", title: "Create your first agent", hint: "Give it a name and instructions.", done: agents.length > 0, cta: "Create above" },
        { key: "kb", title: "Add knowledge", hint: "Files, a website or Q&A so answers are grounded.", done: src.data.length > 0, href: first ? `agents/${first.id}/knowledge` : undefined, cta: "Add sources" },
        { key: "test", title: "Test it in the Playground", hint: "Ask a question and check the citations.", done: conv.data.length > 0, href: first ? `agents/${first.id}/playground` : undefined, cta: "Open Playground" },
        { key: "embed", title: "Put it on your site", hint: "Copy the one-line widget snippet.", done: embedded, href: first ? `agents/${first.id}/embed` : undefined, cta: "Get snippet" },
        { key: "team", title: "Invite a teammate", hint: "Give support staff inbox access.", done: mem.data.length > 1, href: "settings/members", cta: "Invite" },
      ]);
    })();
    return () => { alive = false; };
  }, [ws.id, agents, key]);
  if (!steps || hidden) return null;
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  return (
    <div className="onb">
      <button className="icon-btn2 x" aria-label="Dismiss checklist" onClick={() => { setHidden(true); try { localStorage.setItem(key, "hidden"); } catch { /* ignore */ } }}><Icon name="x" size={16} /></button>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap", paddingRight: 28 }}><h2>Get your agent live</h2><button className="btn btn-accent btn-sm" onClick={() => go("onboarding")}>Open guided setup</button></div>
      <p className="hint">{done} of {steps.length} done. Most teams finish this in under ten minutes.</p>
      <div className="bar"><i style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol>{steps.map((s) => (
        <li key={s.key} className={s.done ? "done" : ""}>
          <span className="tick">{s.done && <Icon name="check" size={13} stroke={3} />}</span>
          <div><b>{s.title}</b><div className="hint">{s.hint}</div>{!s.done && s.href && <button className="lnk" onClick={() => { if (s.key === "embed") try { localStorage.setItem(`ab_embed_${ws.id}`, "1"); } catch { /* ignore */ } go(s.href!); }}>{s.cta} →</button>}</div>
        </li>))}
      </ol>
    </div>
  );
}
