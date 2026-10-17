"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";

interface Pillar { key: string; title: string; blurb: string; tag: string; headline: string; body: string; icon: string; visual: ReactNode }

const row = (a: string, b: ReactNode) => <div className="row"><span>{a}</span>{b}</div>;
const PILLARS: Pillar[] = [
  {
    key: "knowledge", title: "Knowledge", icon: "M4 6h16M4 12h16M4 18h10",
    blurb: "Turn documents, sites and Q&A into a grounded knowledge layer.",
    tag: "Knowledge", headline: "One knowledge base behind every agent",
    body: "Upload files, crawl your site or paste answers. Content is chunked, embedded and searched with hybrid retrieval, so replies cite their sources and say “I don’t know” instead of guessing.",
    visual: <>{row("help-center.pdf", <span className="pill ok">ready</span>)}{row("docs.example.com · 84 pages", <span className="pill ok">ready</span>)}{row("pricing-faq (Q&A)", <span className="pill">embedding</span>)}{row("returns-policy.docx", <span className="pill">queued</span>)}</>,
  },
  {
    key: "actions", title: "Actions", icon: "M13 3L4 14h7l-1 7 9-11h-7l1-7z",
    blurb: "Let agents call APIs, capture leads and escalate to people.",
    tag: "Actions", headline: "Connect agents to the tools your business runs on",
    body: "Define actions with JSON-Schema parameters, secure credentials and optional human confirmation for anything with side effects. Every call is validated, rate limited and written to the audit trail.",
    visual: <>{row("collect_lead", <span className="pill ok">enabled</span>)}{row("escalate_to_human", <span className="pill ok">enabled</span>)}{row("create_refund", <span className="pill">needs approval</span>)}{row("lookup_order  GET /orders/{id}", <span className="pill ok">enabled</span>)}</>,
  },
  {
    key: "agents", title: "Agents", icon: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
    blurb: "Configure tone, instructions, guardrails and model per agent.",
    tag: "Agents", headline: "Agents that follow your playbook",
    body: "Write instructions in plain language, set guardrails, pick a model and preview in the Playground before publishing. Every change is versioned so you can roll back in one click.",
    visual: <>{row("Support agent", <span className="pill ok">v7 live</span>)}{row("Sales qualifier", <span className="pill">v3 draft</span>)}{row("Billing helper", <span className="pill ok">v2 live</span>)}{row("Guardrails", <span className="pill">12 rules</span>)}</>,
  },
  {
    key: "control", title: "Control", icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z",
    blurb: "Roles, audit logs and tenant isolation by default.",
    tag: "Control", headline: "Oversight for autonomous systems",
    body: "Workspaces enforce row-level security in the database, API keys are hashed and scoped, and security-relevant events land in an append-only audit log.",
    visual: <>{row("apikey.created", <span className="pill">just now</span>)}{row("member.role_changed", <span className="pill">2m ago</span>)}{row("agent.updated", <span className="pill">9m ago</span>)}{row("invitation.accepted", <span className="pill">1h ago</span>)}</>,
  },
];

export function Platform() {
  const [i, setI] = useState(0);
  const p = PILLARS[i]!;
  return (
    <>
      <div className="pillars" role="tablist" aria-label="Platform pillars">
        {PILLARS.map((x, n) => (
          <button key={x.key} role="tab" aria-selected={n === i} className="pillar" onClick={() => setI(n)}>
            <span className="ico"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={x.icon} /></svg></span>
            <h3>{x.title}</h3><p>{x.blurb}</p>
          </button>
        ))}
      </div>
      <div className="feature" role="tabpanel">
        <div>
          <div className="tag">{p.tag}</div>
          <h3>{p.headline}</h3>
          <p>{p.body}</p>
          <Link href="/signup" className="btn btn-ghost">Try it free</Link>
        </div>
        <div className="vis" aria-hidden>{p.visual}</div>
      </div>
    </>
  );
}
