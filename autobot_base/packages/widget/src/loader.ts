/** Host-page loader (kept tiny): a launcher button plus a sandbox-isolated iframe. No host DOM access beyond the two elements it creates. */
(() => {
  const script = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>("script[data-agent]");
  const key = script?.dataset.agent; if (!key || !script) return;
  const origin = new URL(script.src).origin;
  type Handler = (args: Record<string, unknown>) => unknown | Promise<unknown>;
  const handlers = new Map<string, Handler>();
  let open = false; let frame: HTMLIFrameElement | null = null; let btn: HTMLButtonElement; let identity: string | null = null;

  const style = (e: HTMLElement, s: Record<string, string>) => Object.assign(e.style, s);

  async function init() {
    let theme = { primary: "#111111", position: "right", title: "Chat with us", dark: false };
    try { const r = await fetch(`${origin}/public/agents/${key}/config`); if (!r.ok) return; /* unpublished or unavailable: render nothing */ theme = { ...theme, ...((await r.json()) as { theme: typeof theme }).theme }; } catch { return; }
    const side = theme.position === "left" ? "left" : "right";
    btn = document.createElement("button"); btn.type = "button"; btn.setAttribute("aria-label", "Open chat"); btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/></svg>';
    style(btn, { position: "fixed", bottom: "20px", [side]: "20px", width: "56px", height: "56px", borderRadius: "50%", border: "0", cursor: "pointer", background: /^#[0-9a-f]{6}$/i.test(theme.primary) ? theme.primary : "#111", color: "#fff", boxShadow: "0 8px 30px rgba(0,0,0,.25)", zIndex: "2147483646", display: "grid", placeItems: "center" });
    btn.onclick = () => toggle(!open);
    document.body.append(btn);
    (frameSide = side);
  }
  let frameSide = "right";

  function ensureFrame() {
    if (frame) return frame;
    frame = document.createElement("iframe"); frame.src = `${origin}/embed/${key}`; frame.title = "Chat"; frame.setAttribute("allow", "clipboard-write");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms");
    style(frame, { position: "fixed", bottom: "88px", [frameSide]: "20px", width: "min(380px, calc(100vw - 24px))", height: "min(620px, calc(100vh - 110px))", border: "0", borderRadius: "16px", boxShadow: "0 20px 60px rgba(0,0,0,.35)", zIndex: "2147483647", background: "#fff", colorScheme: "normal" });
    frame.addEventListener("load", () => { if (identity) frame!.contentWindow?.postMessage({ type: "ab:identify", token: identity }, origin); });
    document.body.append(frame); return frame;
  }
  function toggle(v: boolean) {
    open = v; const f = ensureFrame(); f.style.display = open ? "block" : "none";
    btn.setAttribute("aria-expanded", String(open)); btn.setAttribute("aria-label", open ? "Close chat" : "Open chat");
    if (open) f.contentWindow?.postMessage({ type: "ab:focus" }, origin); else btn.focus();
  }

  window.addEventListener("message", async (e) => {
    if (e.origin !== origin || !frame || e.source !== frame.contentWindow) return;
    const d = e.data as { type?: string; id?: string; name?: string; args?: Record<string, unknown> };
    if (d.type === "ab:close") toggle(false);
    else if (d.type === "ab:client-action" && d.id && d.name) {
      // Only handlers the host page registered can ever run; the agent cannot execute arbitrary code.
      const h = handlers.get(d.name); let result: unknown;
      if (!h) result = { ok: false, error: `No handler registered for ${d.name}` };
      else { try { result = { ok: true, result: await h(d.args ?? {}) }; } catch (err) { result = { ok: false, error: String((err as Error).message ?? err).slice(0, 200) }; } }
      frame.contentWindow?.postMessage({ type: "ab:client-action-result", id: d.id, result }, origin);
    }
  });

  const api = {
    open: () => toggle(true), close: () => toggle(false),
    /** Pass a server-signed identity JWT (see docs) so conversations link to your logged-in user. */
    identify(token: string) { identity = token; frame?.contentWindow?.postMessage({ type: "ab:identify", token }, origin); },
    registerAction(name: string, fn: Handler) { handlers.set(name, fn); },
  };
  // `Convoro` is the current global; `Agentbase` is kept as an alias so existing embeds keep working.
  Object.assign(window as unknown as Record<string, unknown>, { Convoro: api, Agentbase: api });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => void init()); else void init();
})();
