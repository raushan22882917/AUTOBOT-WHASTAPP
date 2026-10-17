import * as cheerio from "cheerio";
import { AppError } from "@agentbase/core";
import type { Section } from "./chunk.js";

export interface ParseInput { bytes: Buffer; mime?: string; filename?: string; url?: string }
export interface Parsed { title: string; sections: Section[] }

/** Strip control characters that could smuggle terminal/prompt tricks; keep \n and \t. */
/* eslint-disable no-irregular-whitespace */
export const cleanText = (s: string): string =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n");

type Kind = "html" | "md" | "txt" | "csv" | "pdf" | "docx";

export function detectKind({ mime = "", filename = "", url = "" }: Pick<ParseInput, "mime" | "filename" | "url">): Kind {
  const m = mime.toLowerCase();
  const name = (filename || new URL(url || "http://x/").pathname).toLowerCase();
  if (m.includes("pdf") || name.endsWith(".pdf")) return "pdf";
  if (m.includes("wordprocessingml") || name.endsWith(".docx")) return "docx";
  if (m.includes("csv") || name.endsWith(".csv")) return "csv";
  if (m.includes("markdown") || name.endsWith(".md") || name.endsWith(".markdown")) return "md";
  if (m.includes("html") || name.endsWith(".html") || name.endsWith(".htm")) return "html";
  if (m.startsWith("text/") || name.endsWith(".txt") || !m) return "txt";
  throw new AppError("validation_error", `Unsupported file type: ${mime || filename}`);
}

export async function parseDocument(input: ParseInput): Promise<Parsed> {
  const kind = detectKind(input);
  const base = input.filename ?? input.url ?? "Document";
  switch (kind) {
    case "html": return parseHtml(input.bytes.toString("utf8"), input.url);
    case "md": return { title: base, sections: splitMarkdown(cleanText(input.bytes.toString("utf8")), { source: input.filename ?? input.url }) };
    case "txt": return { title: base, sections: [{ text: cleanText(input.bytes.toString("utf8")), metadata: { source: input.filename ?? input.url } }] };
    case "csv": return { title: base, sections: parseCsv(cleanText(input.bytes.toString("utf8")), input.filename) };
    case "pdf": return parsePdf(input.bytes, base);
    case "docx": {
      const mammoth = await import("mammoth");
      const r = await mammoth.extractRawText({ buffer: input.bytes });
      return { title: base, sections: [{ text: cleanText(r.value), metadata: { source: input.filename } }] };
    }
  }
}

function splitMarkdown(text: string, meta: Record<string, unknown>): Section[] {
  const sections: Section[] = [];
  let heading = ""; let buf: string[] = [];
  const flush = () => { const t = buf.join("\n").trim(); if (t) sections.push({ text: heading ? `${heading}\n\n${t}` : t, metadata: { ...meta, heading } }); buf = []; };
  for (const line of text.split("\n")) {
    const m = /^(#{1,3})\s+(.*)$/.exec(line);
    if (m) { flush(); heading = m[2]!.trim(); } else buf.push(line);
  }
  flush();
  return sections;
}

const NOISE = "script, style, noscript, svg, nav, footer, header nav, aside, form, iframe, template, [aria-hidden=true], .cookie, #cookie-banner";

export function parseHtml(html: string, url?: string): Parsed {
  const $ = cheerio.load(html);
  const title = $("title").first().text().trim() || $("h1").first().text().trim() || url || "Web page";
  $(NOISE).remove();
  const root = $("main, article, [role=main]").first().length ? $("main, article, [role=main]").first() : $("body");
  const sections: Section[] = [];
  let heading = ""; let buf: string[] = [];
  const flush = () => {
    const t = buf.join("\n\n").trim();
    if (t) sections.push({ text: heading ? `${heading}\n\n${t}` : t, metadata: { url, title, heading } });
    buf = [];
  };
  root.find("h1,h2,h3,p,li,pre,blockquote,td,th,dd,dt").each((_, el) => {
    const tag = (el as { tagName: string }).tagName;
    const text = cleanText($(el).text().replace(/\s+/g, " ").trim());
    if (!text) return;
    if (/^h[123]$/.test(tag)) { flush(); heading = text; } else if (!$(el).parents("li,p,td,th,blockquote").length) buf.push(tag === "li" ? `• ${text}` : text);
  });
  flush();
  return { title, sections };
}

export function extractLinks(html: string, base: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $("a[href]").each((_, a) => {
    try {
      const u = new URL($(a).attr("href")!, base);
      if (u.protocol === "http:" || u.protocol === "https:") { u.hash = ""; out.add(u.toString()); }
    } catch { /* ignore malformed */ }
  });
  return [...out];
}

export function parseCsv(text: string, filename?: string): Section[] {
  const rows: string[][] = [];
  let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header, ...data] = rows.filter((r) => r.some((c) => c.trim()));
  if (!header) return [];
  const sections: Section[] = [];
  for (let i = 0; i < data.length; i += 20) {
    const text = data.slice(i, i + 20).map((r) => header.map((h, n) => `${h.trim()}: ${(r[n] ?? "").trim()}`).join("; ")).join("\n\n");
    sections.push({ text, metadata: { source: filename, rows: `${i + 1}-${Math.min(i + 20, data.length)}` } });
  }
  return sections;
}

async function parsePdf(bytes: Buffer, title: string): Promise<Parsed> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text as unknown as string[];
  const sections = pages.map((t, i) => ({ text: cleanText(t), metadata: { source: title, page: i + 1 } })).filter((s) => s.text.trim().length > 0);
  if (sections.reduce((n, s) => n + s.text.length, 0) < 20) {
    throw new AppError("validation_error", "No extractable text in PDF (it may be scanned; OCR is not enabled)");
  }
  return { title, sections };
}
