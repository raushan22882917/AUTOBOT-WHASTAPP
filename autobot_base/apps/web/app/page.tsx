import Link from "next/link";
import { Nav, Logo } from "./_components/nav";
import { Platform } from "./_components/platform";
import { Faq } from "./_components/faq";

const MARQUEE = ["Websites", "Help centers", "PDF & DOCX", "Slack", "WhatsApp", "Email", "Voice", "REST API", "Webhooks", "Zapier"];

export default function Home() {
  return (
    <>
      <Nav />
      <main id="main">
        <section className="hero">
          <div className="wrap">
            <div className="hero-grid">
              <h1>Deploy AI agents trained on your own content</h1>
              <div>
                <p>Build support and sales agents that answer from your sources, cite them, take action in your systems and hand off to your team, from first prompt to production in minutes.</p>
                <div className="hero-actions">
                  <Link href="/signup" className="btn btn-primary btn-lg">Start for free</Link>
                  <a href="#how" className="btn btn-ghost btn-lg">See how it works</a>
                </div>
              </div>
            </div>
            <div className="marquee" aria-hidden>
              <div className="marquee-track">{[...MARQUEE, ...MARQUEE].map((m, i) => <span key={i}>◆ {m}</span>)}</div>
            </div>
            <div className="mock" aria-label="Product preview">
              <div className="mock-bar"><i /><i /><i /></div>
              <div className="mock-body">
                <div className="mock-side"><div className="on">Playground</div><div>Knowledge</div><div>Actions</div><div>Conversations</div><div>Analytics</div></div>
                <div className="mock-chat">
                  <div className="bubble me">What’s your refund policy for annual plans?</div>
                  <div className="bubble">Annual plans can be refunded within 30 days of purchase. After that, you can cancel anytime and keep access until the period ends.
                    <div><span className="cite">1 · refund-policy.md</span><span className="cite">2 · pricing-faq</span></div>
                  </div>
                  <div className="bubble me">Can you start a refund for me?</div>
                  <div className="bubble">I can do that. This needs a quick confirmation before I submit it.</div>
                </div>
                <div className="mock-panel">
                  <div><b>Retrieved sources</b>3 passages · top score 0.82</div>
                  <div className="mock-card"><b>Tool call</b>create_refund(order: “A-1042”)<br /><span style={{ color: "#34d399" }}>awaiting approval</span></div>
                  <div className="mock-card"><b>Turn cost</b>1,284 tokens · 1.1s first token</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="s" id="platform">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">Platform</div><h2 className="h2">The infrastructure agents need<br />to run on your business</h2></div>
            <Platform />
          </div>
        </section>

        <section className="s" id="how">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">How it works</div><h2 className="h2">From signup to a working agent in minutes</h2><p className="lead">A simple three-step flow that doesn’t require engineering time.</p></div>
            <div className="steps">
              <div className="step"><div className="n">01</div><h3>Add your knowledge</h3><p>Upload files, crawl your site or paste Q&A. We parse, chunk and embed everything in the background.</p></div>
              <div className="step"><div className="n">02</div><h3>Configure the agent</h3><p>Set instructions, tone, guardrails and actions. Test drafts in the Playground and see every retrieved passage.</p></div>
              <div className="step"><div className="n">03</div><h3>Deploy with control</h3><p>Embed on your site or call the API. Approve sensitive actions, review conversations and roll back instantly.</p></div>
            </div>
          </div>
        </section>

        <section className="s" id="capabilities">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">Capabilities</div><h2 className="h2">Your operating system for agents</h2></div>
            <div className="caps">
              <div className="cap"><h3>Grounded answers <span className="pill ok">Live</span></h3><p>Hybrid retrieval with citations and a no-good-match threshold that triggers fallback or handoff.</p></div>
              <div className="cap"><h3>Custom actions <span className="pill ok">Live</span></h3><p>Call your APIs with schema-validated arguments, encrypted secrets and human confirmation.</p></div>
              <div className="cap"><h3>Human handoff <span className="pill ok">Live</span></h3><p>Escalate by rule into a shared inbox, take over live chats and hand back to the agent.</p></div>
              <div className="cap"><h3>Workspaces &amp; roles <span className="pill ok">Live</span></h3><p>Owner, admin, agent-editor, support-agent and viewer roles with invitations.</p></div>
              <div className="cap"><h3>Scoped API keys <span className="pill ok">Live</span></h3><p>Hashed at rest, least-privilege scopes, revocable, with per-key rate limits.</p></div>
              <div className="cap"><h3>Audit log <span className="pill ok">Live</span></h3><p>An append-only record of security-relevant activity for every workspace.</p></div>
            </div>
          </div>
        </section>

        <section className="s">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">Built safe by default</div><h2 className="h2">Security is part of the foundation</h2></div>
            <div className="facts">
              <div className="fact"><b>RLS</b><span>Row-level tenant isolation in Postgres</span></div>
              <div className="fact"><b>Argon2id</b><span>Password hashing, uniform login errors</span></div>
              <div className="fact"><b>SHA-256</b><span>API keys stored only as hashes</span></div>
              <div className="fact"><b>Append-only</b><span>Audit log the app cannot edit</span></div>
            </div>
          </div>
        </section>

        <section className="s" id="india">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">Built for India</div><h2 className="h2">Pay in rupees. Talk in your customers’ language.</h2></div>
            <div className="caps">
              <div className="cap"><h3>WhatsApp first</h3><p>Answer on WhatsApp Cloud API, Telegram, Slack, email and voice with one agent, one knowledge base and one inbox.</p></div>
              <div className="cap"><h3>Indian languages</h3><p>The chat widget speaks Hindi, Bengali, Tamil, Telugu, Marathi and Gujarati. Agents reply in your customer’s language when you enable it.</p></div>
              <div className="cap"><h3>UPI, cards, netbanking</h3><p>Subscriptions and credit packs are paid through Razorpay in INR. No dollar billing or forex fees on your side.</p></div>
              <div className="cap"><h3>GST invoices</h3><p>Save your GSTIN once. Every payment produces a tax invoice with CGST + SGST or IGST worked out from your state.</p></div>
              <div className="cap"><h3>DPDP-ready tooling</h3><p>Consent notice, access and erasure with receipts, retention windows, and PII redaction that understands Aadhaar, PAN, GSTIN, UPI IDs and +91 numbers.</p></div>
              <div className="cap"><h3>IST by default</h3><p>Business hours, dates and numbers follow Indian conventions (IST, 1,00,000-style grouping).</p></div>
            </div>
          </div>
        </section>

        <section className="s" id="pricing">
          <div className="wrap">
            <div className="s-head"><div className="eyebrow">Pricing</div><h2 className="h2">Simple pricing in rupees</h2><p className="lead">Start free. Message credits are metered per model tier with a hard stop and a warning at 80%.</p></div>
            <div className="plans">
              <div className="plan"><div><div className="eyebrow">Free</div><div className="price">₹0</div><div className="per">100 credits / month</div></div><ul><li>2 agents, 10 sources</li><li>Widget, API and MCP</li><li>Roles, audit log, webhooks</li><li>Community support</li></ul><Link href="/signup" className="btn btn-ghost">Get started</Link></div>
              <div className="plan hot"><div><div className="eyebrow">Standard</div><div className="price">₹3,999<span style={{ fontSize: 16, color: "var(--muted)" }}> /mo</span></div><div className="per">+ 18% GST · 4,000 credits / month</div></div><ul><li>5 agents, 50 sources</li><li>WhatsApp, Slack, Telegram, email</li><li>Helpdesk inbox with SLAs</li><li>GST invoices, pay by UPI or card</li></ul><Link href="/signup" className="btn btn-primary">Start free, upgrade anytime</Link></div>
              <div className="plan"><div><div className="eyebrow">Pro</div><div className="price">₹11,999<span style={{ fontSize: 16, color: "var(--muted)" }}> /mo</span></div><div className="per">+ 18% GST · 20,000 credits / month</div></div><ul><li>25 agents, 250 sources</li><li>Voice and all channels</li><li>Advanced analytics and evals</li><li>Priority support</li></ul><Link href="/signup" className="btn btn-ghost">Get started</Link></div>
            </div>
            <p className="hint" style={{ marginTop: 16 }}>Need more? Buy non-expiring credit packs (₹2,000 per 1,000 credits + GST), or contact us for Enterprise: SSO, custom retention, dedicated support. Prices are shown excluding GST and are billed in INR through Razorpay.</p>
          </div>
        </section>

        <section className="s" id="faq">
          <div className="wrap faq-wrap">
            <div><div className="eyebrow">FAQ</div><h2 className="h2">Frequently asked questions</h2><p className="lead" style={{ marginTop: 14 }}>Everything you need to know about Agentbase.</p></div>
            <Faq />
          </div>
        </section>

        <section className="cta">
          <div className="wrap"><h2>Put an agent to work on your content</h2><p>Create a workspace, add your first agent and start building.</p><Link href="/signup" className="btn btn-primary btn-lg">Get started free</Link></div>
        </section>
      </main>
      <footer className="f"><div className="wrap f-in"><Logo /><nav><a href="#platform">Platform</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><Link href="/legal/dpdp">DPDP</Link><Link href="/login">Log in</Link></nav><span>© {new Date().getFullYear()} Agentbase</span></div></footer>
    </>
  );
}
