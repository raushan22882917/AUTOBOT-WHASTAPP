/** Declarative interactive UI the agent may request (cards, buttons, forms, carousels). Rendered with textContent only. */
export type UiAction = { type: "message"; value: string } | { type: "url"; value: string };
export interface UiButton { label: string; action: UiAction }
export interface UiField { name: string; label: string; type: "text" | "email" | "textarea" | "select" | "number"; required?: boolean; options?: string[] }
export type UiSpec =
  | { type: "buttons"; buttons: UiButton[] }
  | { type: "card"; title: string; body?: string; image?: string; buttons?: UiButton[] }
  | { type: "carousel"; items: { title: string; body?: string; image?: string; buttons?: UiButton[] }[] }
  | { type: "form"; title?: string; fields: UiField[]; submitLabel?: string; messageTemplate?: string };

export const isHttpUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\/[^\s"'<>]+$/i.test(u);

/** Runtime validation shared by server-side tool and client renderer (client never trusts the wire). */
export function validateUi(x: unknown): UiSpec | null {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);
  const buttons = (b: unknown): UiButton[] => (Array.isArray(b) ? b.slice(0, 6).flatMap((x) => {
    const r = x as { label?: unknown; action?: { type?: unknown; value?: unknown } };
    const label = str(r?.label, 60); const t = r?.action?.type; const v = str(r?.action?.value, 500);
    if (!label || !v || (t !== "message" && t !== "url") || (t === "url" && !isHttpUrl(v))) return [];
    return [{ label, action: { type: t, value: v } as UiAction }];
  }) : []);
  const card = (c: unknown) => { const r = c as Record<string, unknown>; const title = str(r?.title, 120); if (!title) return null; return { title, body: str(r.body, 600) ?? undefined, image: isHttpUrl(r.image) ? r.image : undefined, buttons: buttons(r.buttons) }; };
  switch (o.type) {
    case "buttons": { const b = buttons(o.buttons); return b.length ? { type: "buttons", buttons: b } : null; }
    case "card": { const c = card(o); return c ? { type: "card", ...c } : null; }
    case "carousel": { const items = Array.isArray(o.items) ? o.items.slice(0, 8).map(card).filter((c): c is NonNullable<ReturnType<typeof card>> => !!c) : []; return items.length ? { type: "carousel", items } : null; }
    case "form": {
      const fields = Array.isArray(o.fields) ? o.fields.slice(0, 8).flatMap((f) => {
        const r = f as Record<string, unknown>; const name = str(r?.name, 40); const label = str(r?.label, 80);
        if (!name || !/^[\w-]+$/.test(name) || !label || !["text", "email", "textarea", "select", "number"].includes(String(r.type))) return [];
        return [{ name, label, type: r.type as UiField["type"], required: r.required === true, options: Array.isArray(r.options) ? r.options.slice(0, 20).filter((v): v is string => typeof v === "string").map((v) => v.slice(0, 80)) : undefined }];
      }) : [];
      return fields.length ? { type: "form", title: str(o.title, 120) ?? undefined, fields, submitLabel: str(o.submitLabel, 40) ?? undefined, messageTemplate: str(o.messageTemplate, 500) ?? undefined } : null;
    }
    default: return null;
  }
}
