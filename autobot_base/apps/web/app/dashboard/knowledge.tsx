"use client";
import { useState, type FormEvent } from "react";
import { api, canWriteAgents, type Agent, type Workspace } from "./api";
import { useToast } from "./toast";
import { Empty, Err, Loading, Panel, Pill, ago, useAsync } from "./ui";

interface Source { id: string; type: string; title: string; status: string; progress: number; error: string | null; charCount: number; chunkCount: number; recrawlInterval: string | null; lastIngestedAt: string | null }
const tone = (s: string) => (s === "ready" ? "ok" : s === "failed" ? "bad" : "warn") as "ok" | "bad" | "warn";

export function Knowledge({ ws, agent }: { ws: Workspace; agent: Agent }) {
  const write = canWriteAgents(ws.role); const base = `/workspaces/${ws.id}/agents/${agent.id}`;
  const { data, error, reload } = useAsync(() => api<{ data: Source[] }>("GET", `${base}/sources`), [base], (d) => (d?.data.some((s) => s.status !== "ready" && s.status !== "failed") ? 2500 : null));
  const toast = useToast(); const [kind, setKind] = useState<"text" | "qa" | "url" | "crawl" | "file">("text"); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(""); const [hits, setHits] = useState<{ no_match: boolean; chunks: { source_title: string; content: string; score: number; similarity: number | null }[] } | null>(null);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null); setBusy(true);
    const f = new FormData(e.currentTarget); const form = e.currentTarget;
    try {
      if (kind === "file") { const file = f.get("file"); if (!(file instanceof File) || !file.size) throw new Error("Choose a file"); const fd = new FormData(); fd.set("file", file); await api("POST", `${base}/sources/file`, fd); }
      else if (kind === "text") await api("POST", `${base}/sources`, { type: "text", title: String(f.get("title")), text: String(f.get("text")) });
      else if (kind === "qa") {
        const pairs = String(f.get("pairs")).split(/\n{2,}/).map((blk) => { const [qq, ...a] = blk.split("\n"); return { q: (qq ?? "").replace(/^Q:\s*/i, "").trim(), a: a.join("\n").replace(/^A:\s*/i, "").trim() }; }).filter((p) => p.q && p.a);
        if (!pairs.length) throw new Error("Add at least one Q/A pair (question line, then answer lines; blank line between pairs)");
        await api("POST", `${base}/sources`, { type: "qa", title: String(f.get("title")) || "Q&A", pairs });
      } else await api("POST", `${base}/sources`, { type: kind, url: String(f.get("url")), title: String(f.get("title") || "") || undefined, ...(kind === "crawl" ? { maxPages: Number(f.get("maxPages") || 25), maxDepth: Number(f.get("maxDepth") || 2) } : {}), recrawl: f.get("recrawl") || undefined });
      form.reset(); toast.ok("Source added. Ingestion started."); await reload();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function search(e: FormEvent) { e.preventDefault(); setErr(null); try { setHits(await api("POST", `${base}/search`, { query: q })); } catch (x) { setErr((x as Error).message); } }

  return (
    <div className="stack">
      {write && (
        <Panel title="Add knowledge">
          <div className="tabs" style={{ marginBottom: 16 }}>{(["text", "qa", "url", "crawl", "file"] as const).map((k) => <button key={k} type="button" aria-selected={kind === k} onClick={() => setKind(k)}>{{ text: "Text", qa: "Q&A", url: "Web page", crawl: "Website crawl", file: "File" }[k]}</button>)}</div>
          <form onSubmit={add} className="stack" key={kind}>
            {kind !== "file" && kind !== "url" && kind !== "crawl" && <input className="input" name="title" placeholder="Title" required={kind === "text"} maxLength={200} />}
            {kind === "text" && <textarea className="input" name="text" placeholder="Paste text (policies, FAQs, product info)…" required minLength={20} style={{ minHeight: 140 }} />}
            {kind === "qa" && <textarea className="input" name="pairs" placeholder={"What are your hours?\nWe are open 9–5 on weekdays.\n\nDo you ship abroad?\nYes, to 40 countries."} required style={{ minHeight: 160 }} />}
            {(kind === "url" || kind === "crawl") && <><input className="input" name="url" type="url" placeholder="https://example.com/help" required /><input className="input" name="title" placeholder="Title (optional)" /></>}
            {kind === "crawl" && <div className="form-row"><label className="field">Max pages<input className="input" name="maxPages" type="number" min={1} max={1000} defaultValue={25} /></label><label className="field">Depth<input className="input" name="maxDepth" type="number" min={0} max={5} defaultValue={2} /></label></div>}
            {(kind === "url" || kind === "crawl") && <label className="field">Re-crawl<select className="input" name="recrawl" defaultValue=""><option value="">Never</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>}
            {kind === "file" && <input className="input" name="file" type="file" accept=".pdf,.docx,.txt,.md,.csv,.html,.htm" style={{ height: "auto", padding: 10 }} />}
            <p className="hint">{kind === "crawl" ? "Same-origin only, honours robots.txt and sitemaps. Private/internal addresses are blocked." : kind === "file" ? "PDF, DOCX, TXT, MD, CSV, HTML up to 10 MB. Scanned PDFs need OCR (not enabled)." : "Content is chunked and embedded in the background."}</p>
            <div><button className="btn btn-primary" disabled={busy}>{busy ? "Adding…" : "Add source"}</button></div>
          </form>
        </Panel>
      )}
      <Err m={err ?? error} />
      <Panel title="Sources" pad={false}>
        {!data ? <Loading /> : data.data.length === 0 ? <Empty icon="book">No sources yet. Add one above to ground your agent.</Empty> : (
          <div className="list">{data.data.map((s) => (
            <div key={s.id}>
              <div><div>{s.title} <Pill>{s.type}</Pill> <Pill tone={tone(s.status)}>{s.status}{s.status !== "ready" && s.status !== "failed" ? ` ${s.progress}%` : ""}</Pill> {s.recrawlInterval && <Pill>{s.recrawlInterval}</Pill>}</div>
                <small>{s.status === "failed" ? <span style={{ color: "var(--danger)" }}>{s.error}</span> : `${s.chunkCount} chunks · ${s.charCount.toLocaleString()} chars · ingested ${ago(s.lastIngestedAt)}`}</small></div>
              {write && <div className="row-actions"><button className="btn btn-ghost btn-sm" onClick={async () => { await api("POST", `${base}/sources/${s.id}/retry`); void reload(); }}>{s.status === "failed" ? "Retry" : "Re-ingest"}</button><button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete “${s.title}”?`)) { await api("DELETE", `${base}/sources/${s.id}`); void reload(); } }}>Delete</button></div>}
            </div>))}</div>
        )}
      </Panel>
      <Panel title="Test retrieval">
        <form className="form-row" onSubmit={search}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask something your sources should answer…" required /><button className="btn btn-ghost">Search</button></form>
        {hits && <div className="stack" style={{ marginTop: 14 }}>{hits.no_match ? <p className="hint">No good match. The agent would use its fallback message.</p> : hits.chunks.map((c, i) => <div key={i} className="toolrow"><b>{c.source_title}</b> · score {c.score.toFixed(3)}{c.similarity != null ? ` · sim ${c.similarity.toFixed(2)}` : ""}{"\n"}{c.content.slice(0, 400)}</div>)}</div>}
      </Panel>
    </div>
  );
}
