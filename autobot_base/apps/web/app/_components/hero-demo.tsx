"use client";
import { useEffect, useState } from "react";

const SCRIPT: { who: "me" | "bot"; text: string; cite?: string[]; tool?: string }[] = [
  { who: "me", text: "What’s your refund policy for annual plans?" },
  { who: "bot", text: "Annual plans can be refunded within 30 days of purchase. After that you can cancel anytime and keep access until the period ends.", cite: ["refund-policy.md", "pricing-faq"] },
  { who: "me", text: "Can you start a refund for me?" },
  { who: "bot", text: "I can do that. This needs a quick confirmation before I submit it.", tool: "create_refund(order: “A-1042”) → awaiting approval" },
];

/** Looping, scripted product demo (purely presentational; no network). */
export function HeroDemo() {
  const [n, setN] = useState(0); const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setN(SCRIPT.length); return; }
    let t: ReturnType<typeof setTimeout>;
    const step = (i: number) => {
      if (i >= SCRIPT.length) { t = setTimeout(() => { setN(0); step(0); }, 4200); return; }
      const next = SCRIPT[i]!;
      if (next.who === "bot") { setTyping(true); t = setTimeout(() => { setTyping(false); setN(i + 1); step(i + 1); }, 1300); }
      else { t = setTimeout(() => { setN(i + 1); step(i + 1); }, i === 0 ? 700 : 900); }
    };
    step(0); return () => clearTimeout(t);
  }, []);
  const shown = SCRIPT.slice(0, n);
  return (
    <div className="mock-chat" aria-label="Product demo" role="img">
      {shown.map((m, i) => (
        <div key={i} className="fade-in" style={{ display: "grid", gap: 6, justifyItems: m.who === "me" ? "end" : "start" }}>
          <div className={`bubble ${m.who === "me" ? "me" : ""}`}>{m.text}</div>
          {m.cite && <div>{m.cite.map((c, j) => <span key={c} className="cite">{j + 1} · {c}</span>)}</div>}
          {m.tool && <div className="cite" style={{ borderColor: "rgba(255,154,60,.4)", color: "#ffb36b" }}>⚙ {m.tool}</div>}
        </div>
      ))}
      {typing && <div className="bubble fade-in"><span className="typing-dots"><i /><i /><i /></span></div>}
    </div>
  );
}
