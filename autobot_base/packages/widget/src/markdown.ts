/**
 * Minimal, safe markdown -> HTML. ALL input is HTML-escaped first; only a fixed set of tags we generate are emitted,
 * and link targets are restricted to http(s)/mailto. The model's output can never inject markup or script.
 */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const safeUrl = (u: string): string | null => {
  const url = u.replace(/&amp;/g, "&").trim();
  return /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(url) ? escapeHtml(url) : null;
};

function inline(escaped: string): string {
  return escaped
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, "$1<em>$2</em>")
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, text: string, href: string) => { const u = safeUrl(href); return u ? `<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>` : text; })
    .replace(/\[(\d{1,2})\]/g, '<sup class="cite">[$1]</sup>');
}

export function renderMarkdown(src: string): string {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^```/.test(line)) {
      const code: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) code.push(lines[i++]!);
      i++; out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`); continue;
    }
    if (/^\s*([-*•])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•])\s+/.test(lines[i]!)) items.push(`<li>${inline(escapeHtml(lines[i++]!.replace(/^\s*([-*•])\s+/, "")))}</li>`);
      out.push(`<ul>${items.join("")}</ul>`); continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) items.push(`<li>${inline(escapeHtml(lines[i++]!.replace(/^\s*\d+[.)]\s+/, "")))}</li>`);
      out.push(`<ol>${items.join("")}</ol>`); continue;
    }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^```/.test(lines[i]!) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) para.push(lines[i++]!);
    out.push(`<p>${inline(escapeHtml(para.join("\n"))).replace(/\n/g, "<br>")}</p>`);
  }
  return out.join("");
}
