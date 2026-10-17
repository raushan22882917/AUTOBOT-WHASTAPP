"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../_components/icons";

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], pollMs?: number | ((d: T | null) => number | null)) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const load = useCallback(async () => {
    try { const d = await fn(); if (alive.current) { setData(d); setError(null); } return d; }
    catch (e) { if (alive.current) setError((e as Error).message); return null; }
    finally { if (alive.current) setLoading(false); }
  }, deps);
  useEffect(() => { alive.current = true; setLoading(true); void load(); return () => { alive.current = false; }; }, [load]);
  useEffect(() => {
    if (!pollMs) return;
    let t: ReturnType<typeof setTimeout>; let stop = false;
    const tick = async () => { const d = await load(); const ms = typeof pollMs === "function" ? pollMs(d) : pollMs; if (!stop && ms) t = setTimeout(tick, ms); };
    const first = typeof pollMs === "function" ? pollMs(data) : pollMs; if (first) t = setTimeout(tick, first);
    return () => { stop = true; clearTimeout(t); };
  }, [load, typeof pollMs === "function" ? data : pollMs]);
  return { data, error, loading, reload: load, setData };
}

export const ago = (d: string | Date | null | undefined) => { if (!d) return "—"; const t = new Date(d).getTime(); const s = Math.floor((Date.now() - t) / 1000); if (s < 45) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return new Date(d).toLocaleDateString(); };
export const when = (d: string | Date) => new Date(d).toLocaleString();

export const Err = ({ m }: { m: string | null }) => (m ? <p role="alert" className="err" style={{ margin: "10px 0" }}>{m}</p> : null);
export const Empty = ({ children, icon = "sparkle" }: { children: ReactNode; icon?: string }) => <div className="empty"><div className="ei"><Icon name={icon} size={20} /></div>{children}</div>;
export const Loading = () => (
  <div className="panel-b" style={{ display: "grid", gap: 12 }} aria-busy="true" aria-label="Loading">
    <div className="sk" style={{ height: 14, width: "42%" }} /><div className="sk" style={{ height: 14, width: "78%" }} /><div className="sk" style={{ height: 14, width: "64%" }} />
  </div>
);
export const Pill = ({ children, tone }: { children: ReactNode; tone?: "ok" | "bad" | "warn" }) => <span className="pill" style={tone === "ok" ? { color: "var(--ok)", borderColor: "rgba(52,211,153,.35)" } : tone === "bad" ? { color: "var(--danger)", borderColor: "rgba(255,101,104,.4)" } : tone === "warn" ? { color: "#f59e0b", borderColor: "rgba(245,158,11,.4)" } : undefined}>{children}</span>;

export function Panel({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return <section className="panel">{title !== undefined && <div className="panel-h"><span>{title}</span>{actions && <div className="row-actions">{actions}</div>}</div>}{pad ? <div className="panel-b">{children}</div> : children}</section>;
}
export const PageHead = ({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) => (
  <div className="page-h"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{actions && <div className="row-actions">{actions}</div>}</div>
);
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => <div className="stat"><b>{value}</b><span>{label}</span>{hint && <div className="hint">{hint}</div>}</div>;

export function useCopy() {
  const [done, setDone] = useState(false);
  return [done, (t: string) => { void navigator.clipboard.writeText(t); setDone(true); setTimeout(() => setDone(false), 1500); }] as const;
}
export function CopyBtn({ text, label = "Copy" }: { text: string; label?: string }) { const [done, copy] = useCopy(); return <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(text)}>{done ? "Copied" : label}</button>; }

/** Simple hash router: #/agents/<id>/<tab> */
export function useHash(): [string[], (path: string) => void] {
  const read = () => (typeof window === "undefined" ? [] : window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean));
  const [parts, setParts] = useState<string[]>([]);
  useEffect(() => { setParts(read()); const h = () => setParts(read()); window.addEventListener("hashchange", h); return () => window.removeEventListener("hashchange", h); }, []);
  return [parts, (p: string) => { window.location.hash = `#/${p}`; }];
}

export const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
export const fmtPct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);
