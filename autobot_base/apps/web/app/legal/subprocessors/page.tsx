export const metadata = { title: "Sub-processors | Agentbase" };
const ROWS = [["Hosting / database / Redis", "Your deployment provider", "All stored data", "Always"], ["LLM providers (Anthropic, OpenAI, Google, custom)", "Selected per agent", "Conversation text + retrieved passages (PII-redacted if enabled)", "When an agent uses that model"], ["Embeddings provider", "Optional", "Source text chunks", "When configured"], ["Stripe", "Optional", "Workspace name, billing contact", "When billing is enabled"], ["Slack, Meta, Telegram, Twilio, Resend", "Optional", "Messages on that channel", "When a channel is connected"], ["Cloudflare Turnstile", "Optional", "Visitor IP + token", "When enabled"]];
export default function Sub() {
  return (<><h1>Sub-processors</h1><p>Vendors receive data only if you configure them. This list is a template: replace it with your actual providers.</p>
    <table className="table" style={{ marginTop: 16 }}><thead><tr><th>Purpose</th><th>Vendor</th><th>Data</th><th>When</th></tr></thead><tbody>{ROWS.map((r) => <tr key={r[0]}>{r.map((c) => <td key={c}>{c}</td>)}</tr>)}</tbody></table></>);
}
