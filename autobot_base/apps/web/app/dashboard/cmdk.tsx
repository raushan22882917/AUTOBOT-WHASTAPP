"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../_components/icons";

export interface Cmd { id: string; label: string; group: string; hint?: string; icon?: string; run: () => void }

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Cmd[] }) {
  const [q, setQ] = useState(""); const [sel, setSel] = useState(0); const ref = useRef<HTMLInputElement>(null);
  const list = useMemo(() => { const t = q.trim().toLowerCase(); return commands.filter((c) => !t || `${c.label} ${c.group} ${c.hint ?? ""}`.toLowerCase().includes(t)).slice(0, 40); }, [q, commands]);
  useEffect(() => { if (open) { setQ(""); setSel(0); setTimeout(() => ref.current?.focus(), 10); } }, [open]);
  useEffect(() => setSel(0), [q]);
  if (!open) return null;
  const go = (c?: Cmd) => { if (!c) return; onClose(); c.run(); };
  let last = "";
  return (
    <div className="cmd-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true" aria-label="Command palette">
      <div className="cmd">
        <input ref={ref} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, agents, actions…" aria-label="Search commands"
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, list.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); } else if (e.key === "Enter") go(list[sel]); else if (e.key === "Escape") onClose(); }} />
        <ul role="listbox">
          {list.length === 0 && <li style={{ cursor: "default" }}>No matches</li>}
          {list.map((c, i) => { const head = c.group !== last ? (last = c.group, <div className="grp" key={`g-${c.group}`}>{c.group}</div>) : null; return (<span key={c.id}>{head}<li role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => go(c)}><Icon name={c.icon ?? "arrow"} size={16} />{c.label}{c.hint && <small>{c.hint}</small>}</li></span>); })}
        </ul>
        <div className="cmd-foot"><span><span className="kbd">↑↓</span> navigate</span><span><span className="kbd">↵</span> open</span><span><span className="kbd">esc</span> close</span></div>
      </div>
    </div>
  );
}
