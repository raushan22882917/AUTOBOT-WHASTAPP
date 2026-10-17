"use client";
import { useState } from "react";

const CATS = ["All", "General", "Security", "Product"] as const;
const FAQ: { c: (typeof CATS)[number]; q: string; a: string }[] = [
  { c: "General", q: "What is Agentbase?", a: "A platform for building AI support and sales agents trained on your own content. Agents answer with citations, take actions through your APIs and hand conversations to your team when needed." },
  { c: "Product", q: "What sources can I train an agent on?", a: "Text, Q&A pairs, URLs, website crawls and uploaded files. Ingestion runs in the background with progress and per-source errors." },
  { c: "Product", q: "Will the agent make things up?", a: "Answers are grounded in retrieved passages and cite them. When nothing relevant is found, the agent falls back to your configured message or escalates." },
  { c: "Security", q: "How is customer data isolated?", a: "Every tenant table carries a workspace id and is protected by Postgres row-level security. The application connects as a restricted role that sees no rows without a tenant context." },
  { c: "Security", q: "How are API keys stored?", a: "Keys are shown once, stored only as a hash, scoped to specific permissions, revocable and rate limited. A key can never mint other keys." },
  { c: "Security", q: "Is there an audit trail?", a: "Yes. Security-relevant events such as key creation, role changes and invitations are written to an append-only audit log per workspace." },
  { c: "General", q: "What is available today?", a: "Knowledge ingestion (files, sites, Q&A), grounded chat with citations, actions and approvals, procedures, the website widget, a helpdesk inbox, Slack/WhatsApp/Telegram/Messenger/email/voice channels, analytics, webhooks, an API with SDKs and MCP, and GDPR tools. See the limitations doc for what has not been live-tested." },
  { c: "Product", q: "Can I use it through an API?", a: "Yes. The REST API supports Bearer API keys, cursor pagination and structured errors with request ids. A published OpenAPI spec and SDKs are planned." },
];

export function Faq() {
  const [cat, setCat] = useState<(typeof CATS)[number]>("All");
  const items = FAQ.filter((f) => cat === "All" || f.c === cat);
  return (
    <div>
      <div className="chips">{CATS.map((c) => <button key={c} className="chip" aria-pressed={c === cat} onClick={() => setCat(c)}>{c}</button>)}</div>
      {items.map((f) => <details className="q" key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
    </div>
  );
}
