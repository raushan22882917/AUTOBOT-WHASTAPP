import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { safeFetch, type SafeFetchOptions } from "@agentbase/ingest";

export interface Inbound { threadId: string; userId: string; userName?: string; text: string; messageId?: string; subject?: string; meta?: Record<string, unknown> }
export interface ChannelRow { id: string; workspaceId: string; agentId: string; type: string; name: string; config: Record<string, any>; webhookToken: string } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface RawReq { headers: Headers; raw: string; url: string; query: URLSearchParams }
export interface SendInput { channel: ChannelRow; secrets: Record<string, string>; threadId: string; userId: string; text: string; meta: Record<string, any>; baseOf: (host: string) => string; fetchOpts?: SafeFetchOptions } // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Adapter {
  secretNames(c: ChannelRow): string[];
  verify(r: RawReq, c: ChannelRow, secrets: Record<string, string>): boolean;
  parse(payload: any, c: ChannelRow): Inbound[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  send(i: SendInput): Promise<void>;
}

const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const hmacHex = (algo: "sha256" | "sha1", key: string, data: string) => createHmac(algo, key).update(data).digest("hex");
const chunks = (t: string, n = 3800) => (t.length <= n ? [t] : t.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) ?? [t]);

async function postJson(url: string, body: unknown, headers: Record<string, string>, fo?: SafeFetchOptions) {
  const r = await safeFetch(url, { ...fo, method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers }, timeoutMs: 10_000, maxBytes: 1_000_000 });
  if (r.status >= 300) throw new Error(`Provider returned HTTP ${r.status}`);
  return r;
}

export const telegram: Adapter = {
  secretNames: (c) => [c.config.botTokenSecret],
  verify: (r, c) => eq(r.headers.get("x-telegram-bot-api-secret-token") ?? "", String(c.config.webhookSecret ?? "\0")),
  parse(p) {
    const m = p?.message; if (!m?.text || !m.chat?.id || m.from?.is_bot) return [];
    return [{ threadId: String(m.chat.id), userId: String(m.from?.id ?? m.chat.id), userName: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || undefined, text: String(m.text), messageId: String(p.update_id) }];
  },
  async send(i) { for (const part of chunks(i.text)) await postJson(`${i.baseOf("api.telegram.org")}/bot${i.secrets[i.channel.config.botTokenSecret]}/sendMessage`, { chat_id: i.threadId, text: part }, {}, i.fetchOpts); },
};

export const slack: Adapter = {
  secretNames: (c) => [c.config.botTokenSecret, c.config.signingSecret],
  verify(r, c, s) {
    const ts = r.headers.get("x-slack-request-timestamp") ?? ""; const sig = r.headers.get("x-slack-signature") ?? "";
    if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay protection
    return eq(sig, `v0=${hmacHex("sha256", s[c.config.signingSecret] ?? "\0", `v0:${ts}:${r.raw}`)}`);
  },
  parse(p) {
    const e = p?.event; if (p?.type !== "event_callback" || !e || e.type !== "message" && e.type !== "app_mention") return [];
    if (e.bot_id || e.subtype || !e.text) return []; // never answer bots (loop protection) or edits/joins
    return [{ threadId: `${e.channel}:${e.thread_ts ?? e.ts}`, userId: String(e.user), text: String(e.text).replace(/<@[A-Z0-9]+>\s*/g, "").trim(), messageId: String(p.event_id ?? e.client_msg_id ?? e.ts), meta: { channel: e.channel, thread_ts: e.thread_ts ?? e.ts } }];
  },
  async send(i) { for (const part of chunks(i.text, 3000)) await postJson(`${i.baseOf("slack.com")}/api/chat.postMessage`, { channel: i.meta.channel, thread_ts: i.meta.thread_ts, text: part }, { authorization: `Bearer ${i.secrets[i.channel.config.botTokenSecret]}` }, i.fetchOpts); },
};

const metaVerify = (r: RawReq, c: ChannelRow, s: Record<string, string>) => {
  const sig = r.headers.get("x-hub-signature-256") ?? "";
  return eq(sig, `sha256=${hmacHex("sha256", s[c.config.appSecretSecret] ?? "\0", r.raw)}`);
};

export const whatsapp: Adapter = {
  secretNames: (c) => [c.config.accessTokenSecret, c.config.appSecretSecret],
  verify: metaVerify,
  parse(p) {
    const out: Inbound[] = [];
    for (const en of p?.entry ?? []) for (const ch of en.changes ?? []) {
      const names = new Map<string, string>((ch.value?.contacts ?? []).map((x: any) => [x.wa_id, x.profile?.name])); // eslint-disable-line @typescript-eslint/no-explicit-any
      for (const m of ch.value?.messages ?? []) if (m.type === "text" && m.text?.body) out.push({ threadId: String(m.from), userId: String(m.from), userName: names.get(m.from), text: String(m.text.body), messageId: String(m.id) });
    }
    return out;
  },
  async send(i) { for (const part of chunks(i.text, 4000)) await postJson(`${i.baseOf("graph.facebook.com")}/v20.0/${i.channel.config.phoneNumberId}/messages`, { messaging_product: "whatsapp", to: i.threadId, type: "text", text: { body: part } }, { authorization: `Bearer ${i.secrets[i.channel.config.accessTokenSecret]}` }, i.fetchOpts); },
};

export const messenger: Adapter = {
  secretNames: (c) => [c.config.pageTokenSecret, c.config.appSecretSecret],
  verify: metaVerify,
  parse(p) {
    const out: Inbound[] = [];
    for (const en of p?.entry ?? []) for (const m of en.messaging ?? []) if (m.message?.text && !m.message.is_echo) out.push({ threadId: String(m.sender.id), userId: String(m.sender.id), text: String(m.message.text), messageId: String(m.message.mid) });
    return out;
  },
  async send(i) { for (const part of chunks(i.text, 1900)) await postJson(`${i.baseOf("graph.facebook.com")}/v20.0/me/messages`, { recipient: { id: i.threadId }, messaging_type: "RESPONSE", message: { text: part } }, { authorization: `Bearer ${i.secrets[i.channel.config.pageTokenSecret]}` }, i.fetchOpts); },
};

const normSubject = (s: string) => s.replace(/^((re|fwd?|aw):\s*)+/i, "").trim().toLowerCase();
const addr = (s: string) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase();

/** Provider-agnostic inbound email (Postmark/Resend/SendGrid-style JSON). Thread-aware via References/In-Reply-To, falling back to sender+subject. */
export const email: Adapter = {
  secretNames: (c) => [c.config.resendKeySecret],
  verify: () => true, // authenticated by the unguessable webhook token in the URL
  parse(p) {
    const from = addr(String(p?.from ?? "")); const text = String(p?.text ?? p?.TextBody ?? "").split(/\n-- ?\n|\nOn .+ wrote:\n|\n>/)[0]!.trim(); // drop signature and quoted history
    if (!from || !text) return [];
    const refs = String(p.references ?? p.References ?? p.inReplyTo ?? p.InReplyTo ?? "").split(/\s+/).filter(Boolean);
    const subject = String(p.subject ?? p.Subject ?? "");
    const threadId = refs[0] ? `msg:${refs[0]}` : `sub:${createHash("sha1").update(`${from}|${normSubject(subject)}`).digest("hex").slice(0, 24)}`;
    return [{ threadId, userId: from, userName: String(p.fromName ?? "") || undefined, text, subject, messageId: String(p.messageId ?? p.MessageID ?? "") || undefined, meta: { subject, messageId: p.messageId ?? p.MessageID, references: refs } }];
  },
  async send(i) {
    const subject = String(i.meta.subject ?? "Re: your message"); const re = /^re:/i.test(subject) ? subject : `Re: ${subject}`;
    await postJson(`${i.baseOf("api.resend.com")}/emails`, { from: i.channel.config.fromAddress, to: [i.userId], subject: re, text: i.text, headers: { ...(i.meta.messageId ? { "In-Reply-To": String(i.meta.messageId), References: [...((i.meta.references as string[]) ?? []), String(i.meta.messageId)].join(" ") } : {}) } }, { authorization: `Bearer ${i.secrets[i.channel.config.resendKeySecret]}` }, i.fetchOpts);
  },
};

/** Twilio request validation: base64(HMAC-SHA1(authToken, url + sorted key/value pairs)). */
export function twilioSignatureValid(authToken: string, url: string, params: Record<string, string>, header: string): boolean {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const want = createHmac("sha1", authToken).update(data).digest("base64");
  return eq(header, want);
}

export const ADAPTERS: Record<string, Adapter | undefined> = { telegram, slack, whatsapp, messenger, email };
export const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
