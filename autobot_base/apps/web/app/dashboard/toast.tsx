"use client";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Icon } from "../_components/icons";

type T = { id: number; kind: "ok" | "bad"; text: string };
const Ctx = createContext<{ ok: (t: string) => void; bad: (t: string) => void }>({ ok: () => {}, bad: () => {} });
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const push = useCallback((kind: "ok" | "bad", text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === "bad" ? 6000 : 3200);
  }, []);
  return (
    <Ctx.Provider value={{ ok: (t) => push("ok", t), bad: (t) => push("bad", t) }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{items.map((t) => <div key={t.id} className={`toast ${t.kind}`}><Icon name={t.kind === "ok" ? "check" : "alert"} size={18} />{t.text}</div>)}</div>
    </Ctx.Provider>
  );
}
