"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icon } from "../_components/icons";
import { api, sse, type Agent, type Workspace } from "./api";
import { useToast } from "./toast";
import { CopyBtn, Err, Loading, Pill, lines, useAsync } from "./ui";

interface Profile { businessName: string; website: string; description: string; industry: string; supportEmail: string; supportPhone: string; language: string }
interface Wiz { step: number; profile: Profile; agentId: string | null; tested: number; behaviourSaved: boolean }
const STEPS = ["Business", "Knowledge", "Behaviour", "Test", "Publish"];
const LANGS: [string, string][] = [["en", "English"], ["hi", "हिन्दी (Hindi)"], ["bn", "বাংলা (Bengali)"], ["ta", "தமிழ் (Tamil)"], ["te", "తెలుగు (Telugu)"], ["mr", "मराठी (Marathi)"], ["gu", "ગુજરાતી (Gujarati)"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"], ["ar", "العربية"]];
const INDUSTRIES = ["Software / SaaS", "E-commerce / Retail", "Education", "Healthcare", "Finance / Fintech", "Travel / Hospitality", "Real estate", "Agency / Services", "Other"];
const EMPTY: Profile = { businessName: "", website: "", description: "", industry: "", supportEmail: "", supportPhone: "", language: "en" };
const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const normUrl = (u: string) => { const t = u.trim(); if (!t) return ""; try { return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).toString(); } catch { return ""; } };
const originsOf = (u: string) => { try { const x = new URL(normUrl(u)); const o = [x.origin]; const h = x.hostname; o.push(`${x.protocol}//${h.startsWith("www.") ? h.slice(4) : `www.${h}`}`); return [...new Set(o)]; } catch { return []; } };

export function Wizard({ ws, go, onDone }: { ws: Workspace; go: (p: string) => void; onDone: () => void }) {
  const key = `ab_wiz_${ws.id}`;
  const [wz, setWz] = useState<Wiz | null>(null);
  useEffect(() => { try { const raw = localStorage.getItem(key); setWz(raw ? (JSON.parse(raw) as Wiz) : { step: 0, profile: EMPTY, agentId: null, tested: 0, behaviourSaved: false }); } catch { setWz({ step: 0, profile: EMPTY, agentId: null, tested: 0, behaviourSaved: false }); } }, [key]);
  const save = useCallback((patch: Partial<Wiz>) => setWz((w) => { const n = { ...(w as Wiz), ...patch }; try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* ignore */ } return n; }), [key]);
  if (!wz) return <Loading />;
  const set = (step: number) => save({ step });
  return (
    <div className="wiz">
      <div className="wiz-head">
        <div><h1>Set up your AI agent</h1><p className="hint">Tell us about your business, add knowledge, test it, then publish. You can leave and come back; progress is saved.</p></div>
        <button className="btn btn-ghost btn-sm" onClick={() => { onDone(); go("agents"); }}>Skip to dashboard</button>
      </div>
      <ol className="wiz-steps" aria-label="Setup steps">{STEPS.map((s, i) => <li key={s} className={i === wz.step ? "on" : i < wz.step ? "done" : ""}><button disabled={i > wz.step && !(i === 1 && wz.agentId)} onClick={() => set(i)}><span>{i < wz.step ? <Icon name="check" size={14} stroke={3} /> : i + 1}</span>{s}</button></li>)}</ol>
      {wz.step === 0 && <StepBusiness ws={ws} wz={wz} save={save} />}
      {wz.step === 1 && wz.agentId && <StepKnowledge ws={ws} wz={wz} save={save} />}
      {wz.step === 2 && wz.agentId && <StepBehaviour ws={ws} wz={wz} save={save} />}
      {wz.step === 3 && wz.agentId && <StepTest ws={ws} wz={wz} save={save} />}
      {wz.step === 4 && wz.agentId && <StepPublish ws={ws} wz={wz} save={save} go={go} onDone={onDone} />}
      {wz.step > 0 && !wz.agentId && <Err m="Complete the Business step first." />}
    </div>
  );
}

type SP = { ws: Workspace; wz: Wiz; save: (p: Partial<Wiz>) => void };

function StepBusiness({ ws, wz, save }: SP) {
  const [p, setP] = useState<Profile>(wz.profile); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const upd = (k: keyof Profile) => (e: { target: { value: string } }) => setP((x) => ({ ...x, [k]: e.target.value }));
  async function next(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const website = normUrl(p.website); if (p.website && !website) throw new Error("Enter a valid website address");
      const profile = { ...p, website };
      const cfg = { profile: { businessName: profile.businessName, website: profile.website, description: profile.description, industry: profile.industry, supportEmail: profile.supportEmail, supportPhone: profile.supportPhone }, languages: [...new Set([profile.language, "en"])] };
      let agentId = wz.agentId;
      if (agentId) await api("PATCH", `/workspaces/${ws.id}/agents/${agentId}`, { name: `${profile.businessName} Assistant`, config: cfg, note: "Onboarding: business details" });
      else { const r = await api<{ agent: Agent }>("POST", `/workspaces/${ws.id}/agents`, { name: `${profile.businessName} Assistant` }); agentId = r.agent.id; await api("PATCH", `/workspaces/${ws.id}/agents/${agentId}`, { config: cfg, note: "Onboarding: business details" }); }
      save({ profile, agentId, step: 1 });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <form className="panel" onSubmit={next}>
      <div className="panel-h">About your business</div>
      <div className="panel-b stack">
        <div className="grid2">
          <label className="field">Business name *<input className="input" value={p.businessName} onChange={upd("businessName")} required maxLength={120} placeholder="Acme Pvt Ltd" autoFocus /></label>
          <label className="field">Website<input className="input" value={p.website} onChange={upd("website")} placeholder="https://acme.in" /></label>
        </div>
        <label className="field">What does your business do? *<textarea className="input" value={p.description} onChange={upd("description")} required minLength={20} maxLength={1500} placeholder="We sell… to… Our customers usually ask about…" style={{ minHeight: 100 }} /></label>
        <div className="grid3">
          <label className="field">Industry<select className="input" value={p.industry} onChange={upd("industry")}><option value="">Select…</option>{INDUSTRIES.map((i) => <option key={i}>{i}</option>)}</select></label>
          <label className="field">Customers mostly speak<select className="input" value={p.language} onChange={upd("language")}>{LANGS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field">Support email<input className="input" type="email" value={p.supportEmail} onChange={upd("supportEmail")} placeholder="support@acme.in" /></label>
        </div>
        <label className="field" style={{ maxWidth: 320 }}>Support phone / WhatsApp (optional)<input className="input" value={p.supportPhone} onChange={upd("supportPhone")} placeholder="+91 98765 43210" /></label>
        <Err m={err} />
        <div className="row-actions"><button className="btn btn-primary btn-lg" disabled={busy}>{busy ? <span className="spin" /> : null} Continue <Icon name="arrow" size={16} /></button></div>
      </div>
    </form>
  );
}

interface Source { id: string; type: string; title: string; status: string; progress: number; error: string | null; chunkCount: number }
function StepKnowledge({ ws, wz, save }: SP) {
  const base = `/workspaces/${ws.id}/agents/${wz.agentId}`; const toast = useToast();
  const list = useAsync(() => api<{ data: Source[] }>("GET", `${base}/sources`), [base], (d) => (d?.data.some((s) => s.status !== "ready" && s.status !== "failed") ? 2000 : null));
  const [site, setSite] = useState(wz.profile.website); const [pages, setPages] = useState(30); const [text, setText] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const sources = list.data?.data ?? []; const ready = sources.filter((s) => s.status === "ready").length; const working = sources.some((s) => s.status !== "ready" && s.status !== "failed");
  const run = async (fn: () => Promise<unknown>, ok: string) => { setErr(null); setBusy(true); try { await fn(); toast.ok(ok); await list.reload(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  const crawled = sources.some((s) => s.type === "crawl");
  return (
    <div className="stack">
      <div className="grid2">
        <section className="panel"><div className="panel-h">Crawl your website</div><div className="panel-b stack">
          <input className="input" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://acme.in" aria-label="Website URL" />
          <label className="field">Pages to read: {pages}<input type="range" min={5} max={100} value={pages} onChange={(e) => setPages(Number(e.target.value))} /></label>
          <p className="hint">We read public pages on this site only (honouring robots.txt and your sitemap). Re-synced weekly so answers stay current.</p>
          <button className="btn btn-primary" disabled={busy || !normUrl(site)} onClick={() => run(() => api("POST", `${base}/sources`, { type: "crawl", url: normUrl(site), maxPages: pages, maxDepth: 2, recrawl: "weekly" }), "Crawl started")}>{crawled ? "Add another crawl" : "Start crawl"}</button>
        </div></section>
        <section className="panel"><div className="panel-h">Upload documents</div><div className="panel-b stack">
          <input className="input" type="file" multiple accept=".pdf,.docx,.txt,.md,.csv,.html,.htm" style={{ height: "auto", padding: 10 }} aria-label="Upload files" onChange={(e) => { const files = [...(e.target.files ?? [])]; if (!files.length) return; void run(async () => { for (const f of files) { const fd = new FormData(); fd.set("file", f); await api("POST", `${base}/sources/file`, fd); } }, `${files.length} file(s) uploaded`); e.target.value = ""; }} />
          <p className="hint">PDF, Word, text, Markdown, CSV or HTML up to 10 MB each: brochures, price lists, policies, FAQs.</p>
        </div></section>
      </div>
      <section className="panel"><div className="panel-h">Paste FAQs or policies</div><div className="panel-b stack">
        <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={"Return policy: items can be returned within 7 days…\nShipping: we deliver across India in 3–5 days…"} style={{ minHeight: 110 }} />
        <div><button className="btn btn-ghost" disabled={busy || text.trim().length < 20} onClick={() => run(async () => { await api("POST", `${base}/sources`, { type: "text", title: "Pasted FAQs and policies", text }); setText(""); }, "Added")}>Add text</button></div>
      </div></section>
      <Err m={err ?? list.error} />
      <section className="panel"><div className="panel-h">Your knowledge {working && <span className="spin" aria-label="Working" />}</div>
        {sources.length === 0 ? <div className="empty">Nothing added yet. Add at least one source to continue.</div> : <div className="list">{sources.map((s) => (
          <div key={s.id}><div>{s.title} <Pill>{s.type}</Pill> <Pill tone={s.status === "ready" ? "ok" : s.status === "failed" ? "bad" : "warn"}>{s.status}{s.status !== "ready" && s.status !== "failed" ? ` ${s.progress}%` : ""}</Pill><small>{s.status === "failed" ? <span style={{ color: "var(--danger)" }}>{s.error}</span> : s.status === "ready" ? `${s.chunkCount} passages indexed` : "Reading and indexing…"}</small></div>
            {s.status === "failed" && <button className="btn btn-ghost btn-sm" onClick={() => run(() => api("POST", `${base}/sources/${s.id}/retry`), "Retrying")}>Retry</button>}</div>))}</div>}
      </section>
      <div className="wiz-nav"><button className="btn btn-ghost" onClick={() => save({ step: 0 })}>Back</button><button className="btn btn-primary btn-lg" disabled={ready === 0 || working} onClick={() => save({ step: 2 })}>{working ? "Waiting for indexing…" : ready === 0 ? "Add a source to continue" : "Continue"} {ready > 0 && !working && <Icon name="arrow" size={16} />}</button></div>
    </div>
  );
}

function StepBehaviour({ ws, wz, save }: SP) {
  const base = `/workspaces/${ws.id}/agents/${wz.agentId}`; const p = wz.profile; const toast = useToast();
  const gen = useMemo(() => ({
    instructions: `You are the AI assistant for ${p.businessName}${p.industry ? `, a business in ` : ""}.\n${p.description}\n\nAnswer customers using only the knowledge provided. Be accurate and helpful, and keep answers short. If you are not sure or the information is missing, say so and ${p.supportEmail ? `suggest they email ${p.supportEmail}` : "offer to connect them with a team member"}${p.supportPhone ? ` or call/WhatsApp ${p.supportPhone}` : ""}.`,
    greeting: `Hi! I'm the ${p.businessName} assistant. How can I help you today?`,
    fallback: `I don't have that information yet. ${p.supportEmail ? `Please email ${p.supportEmail}` : "I can connect you with our team"}${p.supportPhone ? ` or call ${p.supportPhone}` : ""} and we'll help you right away.`,
    suggested: ["What do you offer?", "How much does it cost?", "How can I contact support?"],
    guardrails: ["Never invent prices, discounts, policies or availability that are not in the knowledge.", "Never ask for or repeat passwords, card numbers, OTPs or Aadhaar numbers.", "Do not give legal, medical or financial advice."],
  }), [p]);
  const [f, setF] = useState({ instructions: gen.instructions, tone: "friendly", greeting: gen.greeting, fallback: gen.fallback, suggested: gen.suggested.join("\n"), guardrails: gen.guardrails.join("\n"), human: true, kw: "refund, complaint, legal", sla: 15 });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function next(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      await api("PATCH", base, { instructions: f.instructions, note: "Onboarding: behaviour", config: { tone: f.tone, greeting: f.greeting, fallbackMessage: f.fallback, suggestedQuestions: lines(f.suggested).slice(0, 6), guardrails: lines(f.guardrails), handoff: { onUserRequest: f.human, onNoMatch: false, onNegativeSentiment: f.human, onActionFailure: true, keywords: f.kw.split(",").map((x) => x.trim()).filter(Boolean), slaFirstResponseMinutes: f.sla } } });
      toast.ok("Behaviour saved"); save({ behaviourSaved: true, step: 3 });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <form className="stack" onSubmit={next}>
      <section className="panel"><div className="panel-h">How should your agent behave?</div><div className="panel-b stack">
        <label className="field">Instructions (we drafted these from your answers; edit freely)<textarea className="input" value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} style={{ minHeight: 170 }} /></label>
        <div className="grid2"><label className="field">Tone<select className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })}>{["friendly", "professional", "concise", "playful"].map((t) => <option key={t}>{t}</option>)}</select></label><label className="field">Greeting<input className="input" value={f.greeting} onChange={(e) => setF({ ...f, greeting: e.target.value })} /></label></div>
        <label className="field">When it can't find an answer<textarea className="input" value={f.fallback} onChange={(e) => setF({ ...f, fallback: e.target.value })} style={{ minHeight: 70 }} /></label>
        <div className="grid2"><label className="field">Suggested questions (one per line)<textarea className="input" value={f.suggested} onChange={(e) => setF({ ...f, suggested: e.target.value })} style={{ minHeight: 90 }} /></label><label className="field">Guardrails (one rule per line)<textarea className="input" value={f.guardrails} onChange={(e) => setF({ ...f, guardrails: e.target.value })} style={{ minHeight: 90 }} /></label></div>
      </div></section>
      <section className="panel"><div className="panel-h">Human handoff</div><div className="panel-b stack">
        <label className="chk"><input type="checkbox" checked={f.human} onChange={(e) => setF({ ...f, human: e.target.checked })} /> Hand over to a person when the customer asks, or sounds upset</label>
        <div className="grid2"><label className="field">Also hand over on these words<input className="input" value={f.kw} onChange={(e) => setF({ ...f, kw: e.target.value })} /></label><label className="field">Reply within (minutes)<input className="input" type="number" min={1} value={f.sla} onChange={(e) => setF({ ...f, sla: Number(e.target.value) })} /></label></div>
        <p className="hint">Handed-over chats appear in your Inbox with an SLA timer. You can change all of this later under Config.</p>
      </div></section>
      <Err m={err} />
      <div className="wiz-nav"><button type="button" className="btn btn-ghost" onClick={() => save({ step: 1 })}>Back</button><button className="btn btn-primary btn-lg" disabled={busy}>{busy ? <span className="spin" /> : null} Save and test <Icon name="arrow" size={16} /></button></div>
    </form>
  );
}

interface Turn { role: "user" | "bot"; text: string; cites?: { index: number; title: string; snippet: string }[]; reason?: string }
function StepTest({ ws, wz, save }: SP) {
  const base = `/workspaces/${ws.id}/agents/${wz.agentId}`; const agent = useAsync(() => api<{ agent: Agent }>("GET", `/workspaces/${ws.id}/agents/${wz.agentId}`), [base]);
  const [turns, setTurns] = useState<Turn[]>([]); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [conv, setConv] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const ask = async (m: string) => {
    const q = m.trim(); if (!q || busy) return; setMsg(""); setErr(null); setBusy(true);
    const bot: Turn = { role: "bot", text: "", cites: [] }; setTurns((t) => [...t, { role: "user", text: q }, bot]);
    try { await sse(`${base}/chat`, { message: q, stream: true, conversation_id: conv ?? undefined }, (type, d) => { if (type === "conversation") setConv(d.conversationId); else if (type === "text-delta") { bot.text += d.text; setTurns((t) => [...t]); } else if (type === "citation") { bot.cites!.push(d as never); setTurns((t) => [...t]); } else if (type === "finish") { bot.reason = d.reason; setTurns((t) => [...t]); } else if (type === "error") setErr(d.message); }); save({ tested: wz.tested + 1 }); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); setTimeout(() => end.current?.scrollIntoView({ block: "end" }), 30); }
  };
  const suggested = (agent.data?.agent.config.suggestedQuestions as string[] | undefined) ?? [];
  const noMatch = turns.filter((t) => t.reason === "no_match").length;
  return (
    <div className="stack">
      <section className="panel"><div className="panel-h">Try your agent <Pill tone="ok">private, free testing</Pill></div>
        <div className="chat" style={{ minHeight: 280 }}>
          {turns.length === 0 && <div className="hint">Ask what a real customer would. Answers show their sources underneath.</div>}
          {turns.map((t, i) => <div key={i} style={{ display: "grid", gap: 4, justifyItems: t.role === "user" ? "end" : "start" }}><div className={`b ${t.role === "user" ? "me" : ""}`}>{t.text || "…"}</div>{t.cites && t.cites.length > 0 && <div className="meta">{t.cites.map((c) => <span key={c.index} className="pill" title={c.snippet}>[{c.index}] {c.title}</span>)}</div>}{t.reason === "no_match" && <div className="meta"><Pill tone="warn">No matching knowledge, so the fallback message was used</Pill></div>}</div>)}
          <div ref={end} />
        </div>
        {suggested.length > 0 && <div className="panel-b" style={{ borderTop: "1px solid var(--line)", display: "flex", gap: 8, flexWrap: "wrap" }}>{suggested.map((q) => <button key={q} className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void ask(q)}>{q}</button>)}</div>}
        <form className="chat-in" onSubmit={(e) => { e.preventDefault(); void ask(msg); }}><input className="input" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Type a customer question…" aria-label="Test message" /><button className="btn btn-primary" disabled={busy || !msg.trim()}>Send</button></form>
      </section>
      <Err m={err} />
      {noMatch > 0 && <div className="notice">Some questions found no answer. Add more knowledge or Q&amp;A: <button className="lnk" style={{ background: "none", border: 0, color: "#fff", textDecoration: "underline", cursor: "pointer" }} onClick={() => save({ step: 1 })}>go to Knowledge</button>.</div>}
      <div className="wiz-nav"><button className="btn btn-ghost" onClick={() => save({ step: 2 })}>Back</button><button className="btn btn-primary btn-lg" disabled={wz.tested < 2} onClick={() => save({ step: 4 })}>{wz.tested < 2 ? `Ask ${2 - wz.tested} more question${2 - wz.tested === 1 ? "" : "s"} to continue` : "Looks good, continue"} {wz.tested >= 2 && <Icon name="arrow" size={16} />}</button></div>
    </div>
  );
}

interface Billing { can_publish: boolean; plan: string; status: string; providers: { razorpay: boolean; stripe: boolean }; prices_inr: { standard: number; pro: number } }
function StepPublish({ ws, wz, save, go, onDone }: SP & { go: (p: string) => void; onDone: () => void }) {
  const base = `/workspaces/${ws.id}`; const aBase = `${base}/agents/${wz.agentId}`; const toast = useToast();
  const bill = useAsync(() => api<Billing>("GET", `${base}/billing`), [base]);
  const agent = useAsync(() => api<{ agent: Agent }>("GET", aBase), [aBase]);
  const det = useAsync(() => api<{ legal_name: string | null; gstin: string | null; address: string | null; state_code: string | null; states: Record<string, string> }>("GET", `${base}/billing/details`).catch(() => null), [base]);
  const embed = useAsync(() => api<{ public_key: string; embed_url: string; snippet: string }>("GET", `${aBase}/embed`), [aBase, agent.data?.agent.published]);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [waiting, setWaiting] = useState(false);
  const isAdmin = ws.role === "owner" || ws.role === "admin"; const published = agent.data?.agent.published; const b = bill.data;

  // after sending the user to pay, poll until the plan is active
  useEffect(() => { if (!waiting) return; const t = setInterval(() => { void bill.reload().then((x) => { if (x?.can_publish) { setWaiting(false); toast.ok("Payment received"); } }); }, 3000); const stop = setTimeout(() => setWaiting(false), 5 * 60_000); return () => { clearInterval(t); clearTimeout(stop); }; }, [waiting]);
  const pay = async (plan: string) => { setErr(null); setBusy(true); try { const r = await api<{ url: string }>("POST", `${base}/billing/razorpay/subscribe`, { plan }); window.open(r.url, "_blank", "noopener"); setWaiting(true); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  const publish = async () => {
    setErr(null); setBusy(true);
    try {
      const origins = originsOf(wz.profile.website);
      if (origins.length) await api("PATCH", aBase, { config: { allowedOrigins: origins }, note: "Onboarding: allowed origins" });
      await api("POST", `${aBase}/publish`); toast.ok("Your agent is live"); await agent.reload();
      try { localStorage.setItem(`ab_embed_${ws.id}`, "1"); } catch { /* ignore */ }
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  if (!b || !agent.data) return <Loading />;

  if (published) return (
    <div className="stack">
      <section className="panel live"><div className="panel-h"><span>🎉 {agent.data.agent.name} is live</span><Pill tone="ok">Published</Pill></div><div className="panel-b stack">
        <p>Visitors on {wz.profile.website ? <b>{new URL(normUrl(wz.profile.website) || "https://x").host}</b> : "your site"} can now chat with it. Paste this before <code>&lt;/body&gt;</code> on every page:</p>
        {embed.data && <><pre className="code">{embed.data.snippet}</pre><div className="row-actions"><CopyBtn text={embed.data.snippet} label="Copy snippet" /><a className="btn btn-ghost btn-sm" href={embed.data.embed_url} target="_blank" rel="noreferrer">Open full-page chat</a>{wz.profile.website && <a className="btn btn-ghost btn-sm" href={normUrl(wz.profile.website)} target="_blank" rel="noreferrer">Open your website</a>}</div></>}
        <ol className="hint" style={{ lineHeight: 1.9 }}><li>Add the snippet to your site's layout (WordPress, Shopify and plain HTML all work).</li><li>Reload your site and click the chat bubble to test it live.</li><li>Ask for a human to see the handoff arrive in your Inbox.</li></ol>
        <div className="row-actions"><button className="btn btn-primary" onClick={() => { onDone(); go(`agents/${wz.agentId}/playground`); }}>Go to dashboard</button><button className="btn btn-ghost" onClick={async () => { await api("POST", `${aBase}/unpublish`); await agent.reload(); }}>Unpublish</button></div>
      </div></section>
    </div>
  );

  return (
    <div className="stack">
      <section className="panel"><div className="panel-h">Ready to go live</div><div className="panel-b stack">
        <ul className="ready"><li><Icon name="check" size={16} /> Business profile saved</li><li><Icon name="check" size={16} /> Knowledge indexed</li><li><Icon name="check" size={16} /> Behaviour configured</li><li><Icon name="check" size={16} /> Tested with {wz.tested} question{wz.tested === 1 ? "" : "s"}</li></ul>
        <p className="hint">Testing in the dashboard is always free. Publishing (widget on your site, full-page link, WhatsApp/Slack/email channels) needs a paid plan.</p>
      </div></section>
      <Err m={err} />
      {b.can_publish ? (
        <section className="panel"><div className="panel-h">Publish <Pill tone="ok">{b.plan} plan active</Pill></div><div className="panel-b stack">
          <p className="hint">{originsOf(wz.profile.website).length ? `The widget will be restricted to ${originsOf(wz.profile.website).join(" and ")}.` : "No website was given, so the widget can be embedded anywhere. Restrict origins later under Config."}</p>
          <div><button className="btn btn-accent btn-lg" disabled={busy || !isAdmin && ws.role !== "agent_editor"} onClick={publish}>{busy ? <span className="spin" /> : <Icon name="bolt" size={16} />} Publish my agent</button></div>
        </div></section>
      ) : (
        <>
          <section className="panel"><div className="panel-h">Choose a plan to publish</div><div className="panel-b stack">
            <div className="grid2">{[{ k: "standard", n: "Standard", p: b.prices_inr.standard, d: "4,000 credits/mo · 5 agents · WhatsApp, Slack, Telegram, email · helpdesk inbox" }, { k: "pro", n: "Pro", p: b.prices_inr.pro, d: "20,000 credits/mo · 25 agents · voice and all channels · advanced analytics" }].map((pl) => (
              <div key={pl.k} className={`stat plan-pick${pl.k === "standard" ? " rec" : ""}`}><b>{inr(pl.p)}<span style={{ fontSize: 13, color: "var(--muted)" }}> /month + 18% GST</span></b><span>{pl.n}</span><div className="hint">{pl.d}</div><div className="hint">You pay {inr(Math.round(pl.p * 1.18))} per month</div>
                <button className="btn btn-primary" disabled={busy || !b.providers.razorpay || !isAdmin || !det.data?.legal_name} onClick={() => pay(pl.k)} style={{ marginTop: 8 }}>{busy ? <span className="spin" /> : null} Pay with UPI / card · {pl.n}</button></div>))}</div>
            {!b.providers.razorpay && <div className="notice">Online payments are not enabled on this deployment yet. Ask the platform owner to enable Razorpay, then return here. Your setup is saved.</div>}
            {!isAdmin && <div className="notice">Only a workspace owner or admin can start a payment.</div>}
            {waiting && <div className="notice"><span className="spin" /> Waiting for your payment to confirm… this page updates by itself. <button className="lnk" style={{ background: "none", border: 0, color: "#fff", textDecoration: "underline", cursor: "pointer" }} onClick={() => void bill.reload()}>Check now</button></div>}
          </div></section>
          {isAdmin && <BillingForm base={base} det={det} />}
        </>
      )}
      <div className="wiz-nav"><button className="btn btn-ghost" onClick={() => save({ step: 3 })}>Back</button><button className="btn btn-ghost" onClick={() => { onDone(); go(`agents/${wz.agentId}/playground`); }}>Finish later</button></div>
    </div>
  );
}

function BillingForm({ base, det }: { base: string; det: ReturnType<typeof useAsync<{ legal_name: string | null; gstin: string | null; address: string | null; state_code: string | null; states: Record<string, string> } | null>> }) {
  const toast = useToast(); const [err, setErr] = useState<string | null>(null); const d = det.data;
  return (
    <section className="panel"><div className="panel-h">GST billing details {d?.legal_name && <Pill tone="ok">saved</Pill>}</div>
      <form className="panel-b stack" key={d?.legal_name ?? "new"} onSubmit={async (e) => { e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget); try { await api("PATCH", `${base}/billing/details`, { legal_name: f.get("legal"), gstin: String(f.get("gstin") || ""), address: f.get("address"), ...(f.get("gstin") ? {} : { state_code: f.get("state") }) }); toast.ok("Billing details saved"); await det.reload(); } catch (x) { setErr((x as Error).message); } }}>
        <div className="grid2"><label className="field">Legal / business name<input className="input" name="legal" defaultValue={d?.legal_name ?? ""} required /></label><label className="field">GSTIN (optional)<input className="input" name="gstin" defaultValue={d?.gstin ?? ""} placeholder="27AAPFU0939F1ZV" pattern="[0-9A-Za-z]{15}" /></label></div>
        <label className="field">Billing address<textarea className="input" name="address" defaultValue={d?.address ?? ""} required style={{ minHeight: 70 }} /></label>
        <label className="field">State (if no GSTIN)<select className="input" name="state" defaultValue={d?.state_code ?? ""}><option value="">Select state…</option>{Object.entries(d?.states ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <Err m={err} />
        <div><button className="btn btn-ghost">Save billing details</button></div>
        <p className="hint">Needed to issue your GST tax invoice (CGST + SGST in the seller's state, IGST elsewhere).</p>
      </form>
    </section>
  );
}
