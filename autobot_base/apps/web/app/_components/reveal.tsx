"use client";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/** Fades/slides children in when scrolled into view (respects reduced motion; content stays visible without JS thanks to the .in fallback). */
export function Reveal({ children, delay = 0, className = "", as: Tag = "div" }: { children: ReactNode; delay?: number; className?: string; as?: "div" | "section" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.classList.add("in"); return; }
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    io.observe(el); return () => io.disconnect();
  }, []);
  const style: CSSProperties = delay ? { transitionDelay: `${delay}ms` } : {};
  return <Tag ref={ref as never} className={`reveal ${className}`} style={style}>{children}</Tag>;
}

/** Spotlight hover for bento cards: tracks the cursor with CSS vars. */
export function Spot({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={className} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`); e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`); }}>{children}</div>;
}
