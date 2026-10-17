"use client";
import { useState, type FormEvent } from "react";
import { api, isAdmin, type Workspace } from "./api";
import { CopyBtn, Empty, Err, Loading, PageHead, Panel, Pill, ago, useAsync } from "./ui";

interface Channel { id: string; agentId: string; type: string; name: string; enabled: boolean; webhook_url: string }
const SPEC: Record<string, { label: string; fields: { name: string; label: string; secret?: boolean; placeholder?: string; type?: string }[]; help: string }> = {
  telegram: { label: "Telegram", help: "Create a bot with @BotFather, store its token as a secret, then call setWebhook with the URL and the secret_token shown after creation.", fields: [{ name: "botTokenSecret", label: "Bot token secret", secret: true, placeholder: "TELEGRAM_BOT_TOKEN" }] },
  slack: { label: "Slack", help: "Create a Slack app with the chat:write and message scopes, enable Event Subscriptions with the URL below, and store the bot token and signing secret as secrets.", fields: [{ name: "botTokenSecret", label: "Bot token secret", secret: true, placeholder: "SLACK_BOT_TOKEN" }, { name: "signingSecret", label: "Signing secret", secret: true, placeholder: "SLACK_SIGNING_SECRET" }] },
  whatsapp: { label: "WhatsApp Cloud", help: "In Meta developer settings, set the callback URL and verify token shown after creation and subscribe to messages.", fields: [{ name: "accessTokenSecret", label: "Access token secret", secret: true, placeholder: "WA_ACCESS_TOKEN" }, { name: "appSecretSecret", label: "App secret (secret name)", secret: true, placeholder: "WA_APP_SECRET" }, { name: "phoneNumberId", label: "Phone number ID", placeholder: "1234567890" }] },
  messenger: { label: "Messenger / Instagram", help: "Same Meta webhook setup; use a Page access token.", fields: [{ name: "pageTokenSecret", label: "Page token secret", secret: true, placeholder: "FB_PAGE_TOKEN" }, { name: "appSecretSecret", label: "App secret (secret name)", secret: true, placeholder: "FB_APP_SECRET" }] },
  email: { label: "Email", help: "Point your inbound-email provider (Postmark, Resend inbound, SendGrid Parse…) at the URL. Replies are sent through Resend from your verified domain.", fields: [{ name: "resendKeySecret", label: "Resend API key secret", secret: true, placeholder: "RESEND_API_KEY" }, { name: "fromAddress", label: "From address", placeholder: "support@yourdomain.com", type: "email" }] },
  twilio_voice: { label: "Voice (Twilio)", help: "Set your Twilio number's voice webhook (HTTP POST) and status callback to the URL. Twilio performs speech-to-text and text-to-speech.", fields: [{ name: "authTokenSecret", label: "Twilio auth token secret", secret: true, placeholder: "TWILIO_AUTH_TOKEN" }] },
};

export function Channels({ ws }: { ws: Workspace }) {
  const admin = isAdmin(ws.role); const base = `/workspaces/${ws.id}`;
  const list = useAsync(() => api<{ data: Channel[] }>("GET", `${base}/channels`), [base]);
  const agents = useAsync(() => api<{ data: { id: string; name: string }[] }>("GET", `${base}/agents?limit=100`), [base]);
  const [type, setType] = useState("telegram"); const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<{ webhook_url: string; setup: Record<string, string>; inbound_address?: string } | null>(null);
  const [events, setEvents] = useState<{ id: string; rows: { direction: string; status: string; error: string | null; createdAt: string }[] } | null>(null);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); const f = new FormData(e.currentTarget);
    const config: Record<string, unknown> = {}; for (const fl of SPEC[type]!.fields) config[fl.name] = String(f.get(fl.name) ?? "");
    if (type === "email") config.reviewMode = f.get("reviewMode") === "on";
    try { const r = await api<{ channel: { webhook_url: string; inbound_address?: string }; setup: Record<string, string> }>("POST", `${base}/channels`, { agent_id: f.get("agent"), type, name: String(f.get("name") || SPEC[type]!.label), config }); setCreated({ webhook_url: r.channel.webhook_url, setup: r.setup, inbound_address: r.channel.inbound_address }); await list.reload(); }
    catch (x) { setErr((x as Error).message); }
  }
  return (
    <>
      <PageHead title="Channels" sub="Meet customers where they are. Every channel uses the same agent, knowledge and handoff rules." />
      <Err m={err ?? list.error} />
      {created && <div className="notice"><b>Channel created. Configure your provider:</b><dl className="kv"><dt>Webhook URL</dt><dd><code>{created.webhook_url}</code> <CopyBtn text={created.webhook_url} /></dd>{Object.entries(created.setup).map(([k, v]) => <><dt key={k}>{k}</dt><dd key={k + "v"}>{v}</dd></>)}{created.inbound_address && <><dt>Inbound address</dt><dd><code>{created.inbound_address}</code></dd></>}</dl><div><button className="btn btn-ghost btn-sm" onClick={() => setCreated(null)}>Done</button></div></div>}
      <Panel title="Connected channels" pad={false}>{!list.data ? <Loading /> : list.data.data.length === 0 ? <Empty icon="inbox">No channels connected. The website widget needs none; add one below for messaging, email or voice.</Empty> : <div className="list">{list.data.data.map((c) => (
        <div key={c.id}><div>{c.name} <Pill>{SPEC[c.type]?.label ?? c.type}</Pill> {!c.enabled && <Pill tone="bad">disabled</Pill>}<small>{c.webhook_url}</small></div>
          <div className="row-actions"><button className="btn btn-ghost btn-sm" onClick={async () => setEvents({ id: c.id, rows: (await api<{ data: { direction: string; status: string; error: string | null; createdAt: string }[] }>("GET", `${base}/channels/${c.id}/events`)).data })}>Events</button>
            {admin && <><button className="btn btn-ghost btn-sm" onClick={async () => { await api("PATCH", `${base}/channels/${c.id}`, { enabled: !c.enabled }); void list.reload(); }}>{c.enabled ? "Disable" : "Enable"}</button><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete ${c.name}?`)) { await api("DELETE", `${base}/channels/${c.id}`); void list.reload(); } }}>Delete</button></>}</div></div>))}</div>}</Panel>
      {events && <Panel title="Recent events" pad={false}>{events.rows.length === 0 ? <Empty icon="inbox">No events yet.</Empty> : <table className="table"><tbody>{events.rows.map((r, i) => <tr key={i}><td>{r.direction}</td><td><Pill tone={r.status === "sent" || r.status === "sent_human" ? "ok" : r.status === "error" || r.status === "bad_signature" ? "bad" : undefined}>{r.status}</Pill></td><td className="hint">{r.error}</td><td>{ago(r.createdAt)}</td></tr>)}</tbody></table>}</Panel>}
      {admin && <><div style={{ height: 16 }} /><Panel title="Connect a channel"><form onSubmit={create} className="stack" key={type}>
        <div className="grid3"><label className="field">Type<select className="input" value={type} onChange={(e) => setType(e.target.value)}>{Object.entries(SPEC).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label><label className="field">Agent<select className="input" name="agent" required>{agents.data?.data.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label className="field">Name<input className="input" name="name" placeholder={SPEC[type]!.label} /></label></div>
        {SPEC[type]!.fields.map((f) => <label className="field" key={f.name}>{f.label}<input className="input" name={f.name} placeholder={f.placeholder} required type={f.type ?? "text"} pattern={f.secret ? "[A-Z][A-Z0-9_]{1,63}" : undefined} /></label>)}
        {type === "email" && <label className="chk"><input type="checkbox" name="reviewMode" /> Human review mode: hold AI drafts on a ticket instead of sending</label>}
        <p className="hint">{SPEC[type]!.help} Secret fields take the <b>name</b> of a secret you created under Settings → Secrets.</p>
        <div><button className="btn btn-primary">Create channel</button></div></form></Panel></>}
    </>
  );
}
