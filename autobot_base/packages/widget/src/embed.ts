import { pickLang, RTL, STRINGS, type Strings } from "./i18n.js";
import { renderMarkdown } from "./markdown.js";
import { isHttpUrl, validateUi, type UiButton, type UiSpec } from "@agentbase/core/ui-spec";

interface Config { name: string; greeting: string; suggestedQuestions: string[]; theme: { primary: string; position: string; title: string; dark: boolean }; avatarUrl: string | null; languages: string[] }
interface Citation { index: number; title: string; url?: string; snippet: string }

const root = document.getElementById("app")!;
const KEY = root.dataset.key!;
const base = location.origin;
const LS = (k: string) => `ab:${KEY}:${k}`;
const store = {
  get: (k: string) => { try { return localStorage.getItem(LS(k)); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(LS(k)); else localStorage.setItem(LS(k), v); } catch { /* storage unavailable */ } },
};

let cfg: Config; let t: Strings; let session = store.get("session"); let visitor = store.get("visitor"); let conversationId: string | null = store.get("conv");
let identityToken: string | null = null; let busy = false; let listening: AbortController | null = null;
let log: HTMLElement; let input: HTMLTextAreaElement; let sendBtn: HTMLButtonElement;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const res = await fetch(`${base}/public/agents/${KEY}${path}`, { ...init, headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}), ...(init.headers ?? {}) } });
  if (res.status === 401 && retry) { await newSession(); return api<T>(path, init, false); }
  return res;
}
async function newSession() {
  const res = await fetch(`${base}/public/agents/${KEY}/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...(visitor ? { visitor_id: visitor } : {}), ...(identityToken ? { identity_token: identityToken } : {}) }) });
  if (!res.ok) throw new Error("session");
  const j = (await res.json()) as { session: string; visitor_id: string };
  session = j.session; visitor = j.visitor_id; store.set("session", session); store.set("visitor", visitor);
}

function scroll() { log.scrollTop = log.scrollHeight; }
function addMessage(role: "user" | "assistant", content = ""): { wrap: HTMLElement; body: HTMLElement } {
  const wrap = el("div", `msg ${role}`); const body = el("div", "bubble");
  if (role === "user") body.textContent = content; else body.innerHTML = renderMarkdown(content);
  wrap.append(body); log.append(wrap); scroll(); return { wrap, body };
}
function addCitations(wrap: HTMLElement, cites: Citation[]) {
  if (!cites.length) return;
  const box = el("div", "cites"); box.append(el("span", "cites-label", t.sources));
  for (const c of cites) {
    const chip = isHttpUrl(c.url) ? Object.assign(el("a", "chip", `${c.index}. ${c.title}`), { href: c.url, target: "_blank", rel: "noopener noreferrer nofollow" }) : el("span", "chip", `${c.index}. ${c.title}`);
    chip.title = c.snippet; box.append(chip);
  }
  wrap.append(box);
}
function addFeedback(wrap: HTMLElement, id: string, rating: number | null) {
  const box = el("div", "fb");
  for (const [v, label, glyph] of [[1, t.helpful, "👍"], [-1, t.notHelpful, "👎"]] as const) {
    const b = el("button", "fb-btn", glyph); b.type = "button"; b.setAttribute("aria-label", label); b.setAttribute("aria-pressed", String(rating === v));
    b.onclick = async () => { await api("/feedback", { method: "POST", body: JSON.stringify({ message_id: id, rating: v }) }); box.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true"); };
    box.append(b);
  }
  wrap.append(box);
}
function note(text: string, cls = "note") { const n = el("div", cls, text); n.setAttribute("role", "status"); log.append(n); scroll(); return n; }

function runUi(a: UiButton["action"]) { if (a.type === "url") { if (isHttpUrl(a.value)) window.open(a.value, "_blank", "noopener,noreferrer"); } else void send(a.value); }
function renderButtons(parent: HTMLElement, bs: UiButton[] = []) { if (!bs.length) return; const row = el("div", "ui-btns"); for (const b of bs) { const x = el("button", "ui-btn", b.label); x.type = "button"; x.onclick = () => runUi(b.action); row.append(x); } parent.append(row); }
function renderCard(c: { title: string; body?: string; image?: string; buttons?: UiButton[] }): HTMLElement {
  const card = el("div", "ui-card");
  if (c.image && isHttpUrl(c.image)) { const img = el("img", "ui-img"); img.src = c.image; img.alt = ""; img.loading = "lazy"; img.referrerPolicy = "no-referrer"; card.append(img); }
  card.append(el("strong", "", c.title)); if (c.body) card.append(el("p", "", c.body)); renderButtons(card, c.buttons); return card;
}
function renderUi(raw: unknown) {
  const spec: UiSpec | null = validateUi(raw); if (!spec) return;
  const wrap = el("div", "ui");
  if (spec.type === "buttons") renderButtons(wrap, spec.buttons);
  else if (spec.type === "card") wrap.append(renderCard(spec));
  else if (spec.type === "carousel") { const row = el("div", "ui-carousel"); spec.items.forEach((i) => row.append(renderCard(i))); wrap.append(row); }
  else {
    const f = el("form", "ui-form"); if (spec.title) f.append(el("strong", "", spec.title));
    for (const fl of spec.fields) {
      const lab = el("label", "", fl.label); let ctl: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (fl.type === "textarea") ctl = el("textarea"); else if (fl.type === "select") { const s = el("select"); for (const o of fl.options ?? []) s.append(Object.assign(el("option"), { value: o, textContent: o })); ctl = s; } else { const i = el("input"); i.type = fl.type; ctl = i; }
      ctl.name = fl.name; ctl.required = fl.required === true; lab.append(ctl); f.append(lab);
    }
    const sub = el("button", "ui-btn primary", spec.submitLabel ?? t.send); sub.type = "submit"; f.append(sub);
    f.onsubmit = (e) => { e.preventDefault(); const d = new FormData(f); const vals = Object.fromEntries(spec.fields.map((x) => [x.name, String(d.get(x.name) ?? "")]));
      const msg = spec.messageTemplate ? spec.messageTemplate.replace(/\{(\w+)\}/g, (_m, k: string) => vals[k] ?? "") : Object.entries(vals).map(([k, v]) => `${k}: ${v}`).join("\n"); f.querySelectorAll("input,textarea,select,button").forEach((x) => ((x as HTMLInputElement).disabled = true)); void send(msg); };
    wrap.append(f);
  }
  log.append(wrap); scroll();
}

function parseSse(buf: string): { events: { type: string; data: Record<string, any> }[]; rest: string } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const parts = buf.split("\n\n"); const rest = parts.pop() ?? ""; const events = [];
  for (const p of parts) {
    const type = /^event: (.*)$/m.exec(p)?.[1]; const data = /^data: (.*)$/m.exec(p)?.[1];
    if (type && data) { try { events.push({ type, data: JSON.parse(data) }); } catch { /* skip */ } }
  }
  return { events, rest };
}

const pendingClient = new Map<string, (r: unknown) => void>();
async function handleStream(res: Response) {
  const typing = note(t.typing, "typing"); let msg: ReturnType<typeof addMessage> | null = null; let text = ""; const cites: Citation[] = []; let handoff = false;
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); const p = parseSse(buf); buf = p.rest;
      for (const ev of p.events) {
        const d = ev.data;
        if (ev.type === "conversation") { conversationId = d.conversationId; store.set("conv", conversationId); }
        else if (ev.type === "text-delta") { typing.remove(); msg ??= addMessage("assistant"); text += d.text; msg.body.innerHTML = renderMarkdown(text); scroll(); }
        else if (ev.type === "citation") cites.push({ index: d.index, title: d.title, url: d.url, snippet: d.snippet });
        else if (ev.type === "handoff") handoff = true;
        else if (ev.type === "ui") renderUi(d.spec);
        else if (ev.type === "confirmation-required") { typing.remove(); showConfirmation(d.confirmationId, d.summary); }
        else if (ev.type === "client-action") { await runClientAction(d.toolCallId, d.name, d.args); return; }
        else if (ev.type === "error") { typing.remove(); const n = note(d.code === "credits_exhausted" ? t.error : t.error, "note err"); void n; }
        else if (ev.type === "finish") { typing.remove(); if (msg) { addCitations(msg.wrap, cites); if (d.messageId) addFeedback(msg.wrap, d.messageId, null); } }
      }
    }
  } finally { typing.remove(); }
  if (handoff) { note(t.handoff); void listen(); }
}

/** After handoff, stream human replies pushed by the server (SSE over fetch so we can send the session header). */
async function listen() {
  if (listening || !conversationId || !session) return;
  const ctl = (listening = new AbortController());
  try {
    const res = await fetch(`${base}/public/agents/${KEY}/conversation/stream?conversation_id=${conversationId}`, { headers: { authorization: `Bearer ${session}` }, signal: ctl.signal });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); const p = parseSse(buf); buf = p.rest;
      for (const ev of p.events) {
        if (ev.type !== "message") continue;
        if (ev.data.type === "human-message" && typeof ev.data.text === "string") { const m = addMessage("assistant", ev.data.text); m.wrap.classList.add("human"); }
        else if (ev.data.type === "handback") { ctl.abort(); }
      }
    }
  } catch { /* aborted or offline */ } finally { if (listening === ctl) listening = null; }
}

function showConfirmation(id: string, summary: string) {
  const box = el("div", "ui-card"); box.append(el("p", "", summary));
  const row = el("div", "ui-btns");
  for (const [ok, label] of [[true, t.confirm], [false, t.cancel]] as const) {
    const b = el("button", ok ? "ui-btn primary" : "ui-btn", label); b.type = "button";
    b.onclick = async () => { row.querySelectorAll("button").forEach((x) => ((x as HTMLButtonElement).disabled = true)); await resume("/confirm", { confirmation_id: id, approve: ok }); };
    row.append(b);
  }
  box.append(row); log.append(box); scroll();
}

async function runClientAction(toolCallId: string, name: string, args: unknown) {
  const id = crypto.randomUUID();
  const result = await new Promise<unknown>((resolve) => { pendingClient.set(id, resolve); parent.postMessage({ type: "ab:client-action", id, name, args }, "*"); setTimeout(() => { if (pendingClient.delete(id)) resolve({ ok: false, error: "Action timed out" }); }, 15000); });
  await resume("/tool-result", { conversation_id: conversationId, tool_call_id: toolCallId, result });
}

async function resume(path: string, body: unknown) {
  setBusy(true);
  try { const res = await api(path, { method: "POST", body: JSON.stringify(body) }); if (!res.ok || !res.body) { note(t.error, "note err"); return; } await handleStream(res); }
  catch { note(t.error, "note err"); } finally { setBusy(false); input.focus(); }
}

function setBusy(b: boolean) { busy = b; sendBtn.disabled = b; input.disabled = b; log.setAttribute("aria-busy", String(b)); }

async function send(text: string) {
  const msg = text.trim(); if (!msg || busy) return;
  addMessage("user", msg); setBusy(true);
  try {
    if (!session) await newSession();
    const res = await api("/chat", { method: "POST", body: JSON.stringify({ message: msg, conversation_id: conversationId ?? undefined, stream: true }) });
    if (res.status === 404 && conversationId) { conversationId = null; store.set("conv", null); setBusy(false); return send(msg); }
    if (!res.ok || !res.body) { note(res.status === 429 ? t.error : t.error, "note err"); return; }
    await handleStream(res);
  } catch { note(t.error, "note err"); } finally { setBusy(false); input.focus(); }
}

async function restore() {
  if (!session) await newSession();
  const res = await api("/conversation");
  if (!res.ok) return;
  const j = (await res.json()) as { conversation_id: string | null; status?: string; messages: { id: string; role: "user" | "assistant"; content: string; citations: Citation[]; rating: number | null }[] };
  if (!j.conversation_id || !j.messages.length) return false;
  conversationId = j.conversation_id; store.set("conv", conversationId);
  if ((j as { status?: string }).status === "handoff") void listen();
  for (const m of j.messages) { const r = addMessage(m.role, m.content); if (m.role === "assistant") { addCitations(r.wrap, m.citations ?? []); addFeedback(r.wrap, m.id, m.rating); } }
  return true;
}

async function main() {
  const res = await fetch(`${base}/public/agents/${KEY}/config`);
  if (!res.ok) { root.textContent = "Chat unavailable."; return; }
  cfg = (await res.json()) as Config;
  const lang = pickLang(cfg.languages, []); t = STRINGS[lang]!;
  document.documentElement.lang = lang; document.documentElement.dir = RTL.has(lang) ? "rtl" : "ltr";
  document.body.classList.toggle("dark", cfg.theme.dark);
  if (/^#[0-9a-f]{6}$/i.test(cfg.theme.primary)) document.body.style.setProperty("--primary", cfg.theme.primary);

  const header = el("header", "head");
  if (cfg.avatarUrl && isHttpUrl(cfg.avatarUrl)) { const a = el("img", "avatar"); a.src = cfg.avatarUrl; a.alt = ""; header.append(a); }
  const title = el("h1", "title", cfg.theme.title); header.append(title);
  const close = el("button", "icon-btn", "✕"); close.type = "button"; close.setAttribute("aria-label", t.close); close.onclick = () => parent.postMessage({ type: "ab:close" }, "*"); header.append(close);
  log = el("div", "log"); log.setAttribute("role", "log"); log.setAttribute("aria-live", "polite"); log.setAttribute("aria-label", cfg.theme.title);
  const form = el("form", "composer"); input = el("textarea"); input.rows = 1; input.placeholder = t.placeholder; input.setAttribute("aria-label", t.placeholder); input.maxLength = 4000;
  sendBtn = el("button", "send", t.send); sendBtn.type = "submit";
  form.append(input, sendBtn);
  form.onsubmit = (e) => { e.preventDefault(); const v = input.value; input.value = ""; input.style.height = ""; void send(v); };
  input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } if (e.key === "Escape") parent.postMessage({ type: "ab:close" }, "*"); };
  input.oninput = () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; };
  root.append(header, log, form, el("div", "powered", t.poweredBy));

  let restored = false; try { restored = (await restore()) === true; } catch { /* offline */ }
  if (!restored) {
    addMessage("assistant", cfg.greeting);
    if (cfg.suggestedQuestions.length) { const box = el("div", "ui-btns suggest"); for (const q of cfg.suggestedQuestions) { const b = el("button", "ui-btn", q); b.type = "button"; b.onclick = () => { box.remove(); void send(q); }; box.append(b); } log.append(box); }
  }
  input.focus();
}

window.addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const d = e.data as { type?: string; id?: string; result?: unknown; token?: string; focus?: boolean };
  if (d?.type === "ab:client-action-result" && d.id && pendingClient.has(d.id)) { pendingClient.get(d.id)!(d.result); pendingClient.delete(d.id); }
  else if (d?.type === "ab:identify" && typeof d.token === "string") { identityToken = d.token; session = null; store.set("session", null); store.set("conv", null); conversationId = null; }
  else if (d?.type === "ab:focus") input?.focus();
});

void main();
