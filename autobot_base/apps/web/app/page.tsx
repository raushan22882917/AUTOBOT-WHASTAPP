import Link from "next/link";
import { Faq } from "./_components/faq";
import { HeroDemo } from "./_components/hero-demo";
import { Icon } from "./_components/icons";
import { Logo, Nav } from "./_components/nav";
import { Reveal, Spot } from "./_components/reveal";

const MARQUEE = ["Websites", "Help centers", "PDF & DOCX", "WhatsApp", "Slack", "Telegram", "Messenger", "Email", "Voice", "REST API", "MCP", "Webhooks", "Zapier"];

export default function Home() {
  return (
    <>
      <Nav />
      <main id="main">
        <section className="hero">
          <div className="wrap">
            <div className="hero-grid">
              <div>
                <div className="badge"><b>New</b> Pay in rupees with UPI, GST invoices included <Icon name="arrow" size={14} /></div>
                <h1>AI agents trained on <span className="grad">your own content</span></h1>
                <div className="hero-stats"><div><b>6</b>channels, one agent</div><div><b>11</b>widget languages</div><div><b>≈9 KB</b>widget, gzipped</div></div>
              </div>
              <div>
                <p>Build support and sales agents that answer from your sources, cite them, take action in your systems and hand off to your team, from first prompt to production in minutes.</p>
                <div className="hero-actions">
                  <Link href="/signup" className="btn btn-accent btn-lg">Start for free <Icon name="arrow" size={16} /></Link>
                  <a href="#platform" className="btn btn-ghost btn-lg">See the platform</a>
                </div>
              </div>
            </div>
            <div className="marquee" aria-hidden><div className="marquee-track">{[...MARQUEE, ...MARQUEE].map((m, i) => <span key={i}>◆ {m}</span>)}</div></div>
            <Reveal>
              <div className="mock" aria-label="Product preview">
                <div className="mock-bar"><i /><i /><i /></div>
                <div className="mock-body">
                  <div className="mock-side"><div className="on">Playground</div><div>Knowledge</div><div>Actions</div><div>Inbox</div><div>Analytics</div></div>
                  <HeroDemo />
                  <div className="mock-panel">
                    <div><b>Retrieved sources</b>3 passages · top score 0.82</div>
                    <div className="mock-card"><b>Guardrail</b>Refunds above ₹5,000 need approval</div>
                    <div className="mock-card"><b>Turn cost</b>1,284 tokens · 1 credit</div>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section className="s" id="platform">
          <div className="wrap">
            <Reveal><div className="s-head"><div className="eyebrow">Platform</div><h2 className="h2">Everything an agent needs<br />to run on your business</h2><p className="lead">Knowledge, actions, handoff and channels share one runtime, so what you test in the Playground is exactly what ships.</p></div></Reveal>
            <div className="bento">
              <Reveal className="b-4"><Spot><div className="ico"><Icon name="book" /></div><div><h3>Grounded in your content</h3><p>Upload files, crawl your site or paste Q&amp;A. Hybrid retrieval cites its sources and says “I don’t know” instead of guessing.</p></div><div className="chips-row"><span>PDF</span><span>DOCX</span><span>CSV</span><span>Website crawl</span><span>Q&amp;A</span><span>Auto re-sync</span></div></Spot></Reveal>
              <Reveal className="b-2" delay={80}><Spot><div className="ico"><Icon name="shield" /></div><div><h3>Safe by default</h3><p>Row-level tenant isolation, SSRF-safe fetching, prompt-injection defences.</p></div></Spot></Reveal>
              <Reveal className="b-3" delay={60}><Spot><div className="ico"><Icon name="bolt" /></div><div><h3>Actions with approval</h3><p>Call your APIs with schema-validated arguments and encrypted secrets. Risky steps pause for a human yes.</p></div><div className="flow"><span>User asks</span><i>→</i><span>Validate</span><i>→</i><span>Approve</span><i>→</i><span>Run</span></div></Spot></Reveal>
              <Reveal className="b-3" delay={120}><Spot><div className="ico"><Icon name="users" /></div><div><h3>Helpdesk for AI and humans</h3><p>Escalate by rule into a live inbox with SLAs. Take over a chat, reply, hand back to the agent.</p></div><div className="chips-row"><span>Keyword</span><span>Sentiment</span><span>No match</span><span>Action failed</span></div></Spot></Reveal>
              <Reveal className="b-2"><Spot><div className="ico"><Icon name="chat" /></div><div><h3>Every channel</h3><p>WhatsApp, Slack, Telegram, Messenger, email and voice.</p></div></Spot></Reveal>
              <Reveal className="b-4" delay={80}><Spot><div className="ico"><Icon name="code" /></div><div><h3>An API you’ll actually like</h3><p>REST with OpenAPI, SSE streaming, typed SDKs, signed webhooks and an MCP server.</p></div><div className="code-card"><em>curl</em> -N https://api.you/v1/workspaces/<u>$WS</u>/agents/<u>$AGENT</u>/chat \{"\n"}  -H <em>&quot;Authorization: Bearer ab_live_…&quot;</em> \{"\n"}  -d <em>&apos;{`{"message":"Where is my order?","stream":true}`}&apos;</em></div></Spot></Reveal>
            </div>
          </div>
        </section>

        <section className="s" id="how">
          <div className="wrap">
            <Reveal><div className="s-head"><div className="eyebrow">How it works</div><h2 className="h2">Signup to a working agent in minutes</h2></div></Reveal>
            <div className="steps">
              <Reveal><div className="step"><div className="n">01</div><h3>Add your knowledge</h3><p>Upload files, crawl your site or paste Q&amp;A. Ingestion runs in the background with live progress.</p></div></Reveal>
              <Reveal delay={90}><div className="step"><div className="n">02</div><h3>Configure and test</h3><p>Set instructions, guardrails and actions. Compare models side by side in the Playground before publishing.</p></div></Reveal>
              <Reveal delay={180}><div className="step"><div className="n">03</div><h3>Deploy and improve</h3><p>Embed the widget or connect a channel. Teach the agent from questions it couldn’t answer.</p></div></Reveal>
            </div>
          </div>
        </section>

        <section className="s" id="capabilities">
          <div className="wrap">
            <Reveal><div className="s-head"><div className="eyebrow">Capabilities</div><h2 className="h2">Your operating system for agents</h2></div></Reveal>
            <div className="caps">
              {[["Versioned config", "Every change is a version. Roll back in one click; test drafts before publishing."], ["Procedures", "Plain-language step flows with branching on action results and a full trace."], ["Interactive widgets", "Cards, buttons and forms from a validated spec: never raw HTML from a model."], ["Evaluation harness", "Golden questions with regression detection between instruction or model changes."], ["Analytics and improve loop", "Resolution, handoff, helpfulness, and one-click answers for unanswered questions."], ["Privacy toolkit", "GDPR/DPDP export and verified erasure, retention windows, PII redaction, HIPAA mode."]].map(([t, d], i) => (
                <Reveal key={t} delay={i * 60}><div className="cap"><h3>{t}</h3><p>{d}</p></div></Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="s" id="india">
          <div className="wrap">
            <Reveal><div className="s-head"><div className="eyebrow">Built for India</div><h2 className="h2">Pay in rupees. Talk in your customers’ language.</h2></div></Reveal>
            <div className="bento">
              <Reveal className="b-3"><Spot><div className="ico"><Icon name="chat" /></div><div><h3>WhatsApp first</h3><p>Answer on the WhatsApp Cloud API, Telegram, Slack, email and voice with one agent, one knowledge base and one inbox.</p></div></Spot></Reveal>
              <Reveal className="b-3" delay={80}><Spot><div className="ico"><Icon name="globe" /></div><div><h3>Indian languages</h3><p>The widget speaks Hindi, Bengali, Tamil, Telugu, Marathi and Gujarati; agents reply in your customer’s language.</p></div><div className="chips-row"><span>हिन्दी</span><span>বাংলা</span><span>தமிழ்</span><span>తెలుగు</span><span>मराठी</span><span>ગુજરાતી</span></div></Spot></Reveal>
              <Reveal className="b-2"><Spot><div className="ico"><Icon name="rupee" /></div><div><h3>UPI, cards, netbanking</h3><p>Billed in INR through Razorpay.</p></div></Spot></Reveal>
              <Reveal className="b-2" delay={80}><Spot><div className="ico"><Icon name="book" /></div><div><h3>GST invoices</h3><p>CGST + SGST or IGST from your GSTIN and state.</p></div></Spot></Reveal>
              <Reveal className="b-2" delay={160}><Spot><div className="ico"><Icon name="shield" /></div><div><h3>DPDP tooling</h3><p>Erasure receipts, retention, Aadhaar/PAN/UPI redaction.</p></div></Spot></Reveal>
            </div>
          </div>
        </section>

        <section className="s" id="pricing">
          <div className="wrap">
            <Reveal><div className="s-head"><div className="eyebrow">Pricing</div><h2 className="h2">Simple pricing in rupees</h2><p className="lead">Start free. Message credits are metered per model tier with a hard stop and a warning at 80%.</p></div></Reveal>
            <div className="plans">
              <Reveal><div className="plan"><div><div className="eyebrow" style={{ color: "var(--muted-2)" }}>Free</div><div className="price">₹0</div><div className="per">100 credits / month</div></div><ul><li>2 agents, 10 sources</li><li>Widget, API and MCP</li><li>Roles, audit log, webhooks</li><li>Community support</li></ul><Link href="/signup" className="btn btn-ghost">Get started</Link></div></Reveal>
              <Reveal delay={90}><div className="plan hot"><div><div className="eyebrow" style={{ color: "var(--muted-2)" }}>Standard</div><div className="price">₹3,999<span style={{ fontSize: 16, color: "var(--muted)" }}> /mo</span></div><div className="per">+ 18% GST · 4,000 credits / month</div></div><ul><li>5 agents, 50 sources</li><li>WhatsApp, Slack, Telegram, email</li><li>Helpdesk inbox with SLAs</li><li>GST invoices, pay by UPI or card</li></ul><Link href="/signup" className="btn btn-accent">Start free, upgrade anytime</Link></div></Reveal>
              <Reveal delay={180}><div className="plan"><div><div className="eyebrow" style={{ color: "var(--muted-2)" }}>Pro</div><div className="price">₹11,999<span style={{ fontSize: 16, color: "var(--muted)" }}> /mo</span></div><div className="per">+ 18% GST · 20,000 credits / month</div></div><ul><li>25 agents, 250 sources</li><li>Voice and all channels</li><li>Advanced analytics and evals</li><li>Priority support</li></ul><Link href="/signup" className="btn btn-ghost">Get started</Link></div></Reveal>
            </div>
            <p className="hint" style={{ marginTop: 18 }}>Need more? Buy non-expiring credit packs (₹2,000 per 1,000 credits + GST), or contact us for Enterprise: SSO, custom retention, dedicated support. Prices exclude GST and are billed in INR through Razorpay.</p>
          </div>
        </section>

        <section className="s" id="faq">
          <div className="wrap faq-wrap">
            <Reveal><div><div className="eyebrow">FAQ</div><h2 className="h2">Frequently asked questions</h2><p className="lead" style={{ marginTop: 14 }}>Everything you need to know about Agentbase.</p></div></Reveal>
            <Faq />
          </div>
        </section>

        <section className="cta">
          <div className="wrap"><Reveal><h2>Put an agent to work on your content</h2><p>Create a workspace, add your first source and have a cited answer in minutes.</p><Link href="/signup" className="btn btn-accent btn-lg">Get started free <Icon name="arrow" size={16} /></Link></Reveal></div>
        </section>
      </main>
      <footer className="f">
        <div className="wrap">
          <div className="fcols">
            <div><Logo /><p style={{ marginTop: 12, maxWidth: 280, lineHeight: 1.6 }}>AI agents for support and sales, trained on your own content.</p></div>
            <div><h4>Product</h4><a href="#platform">Platform</a><a href="#pricing">Pricing</a><a href="#india">India</a><a href="#faq">FAQ</a></div>
            <div><h4>Developers</h4><a href="/api/openapi.json">OpenAPI</a><Link href="/login">Dashboard</Link></div>
            <div><h4>Legal</h4><Link href="/legal/privacy">Privacy</Link><Link href="/legal/dpdp">DPDP Act</Link><Link href="/legal/dpa">DPA</Link><Link href="/legal/subprocessors">Sub-processors</Link></div>
          </div>
          <div style={{ marginTop: 32, paddingTop: 20, borderTop: "1px solid var(--line)", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><span>© {new Date().getFullYear()} Agentbase</span><span>Made for teams that talk to customers</span></div>
        </div>
      </footer>
    </>
  );
}
