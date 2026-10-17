"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { BRAND } from "./brand";

const LINKS = [["Platform", "#platform"], ["How it works", "#how"], ["Capabilities", "#capabilities"], ["India", "#india"], ["Pricing", "#pricing"], ["FAQ", "#faq"]] as const;

/** The Convoro mark: a speech bubble whose "o" is a voice ring, on a warm-to-violet gradient tile. */
export function LogoMark({ size = 24 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ flex: "none", filter: "drop-shadow(0 2px 10px rgba(255,95,109,.35))" }}>
      <defs><linearGradient id={`g${id}`} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffb347" /><stop offset=".55" stopColor="#ff5f6d" /><stop offset="1" stopColor="#7c5cff" /></linearGradient></defs>
      <rect width="32" height="32" rx="9" fill={`url(#g${id})`} />
      <circle cx="16" cy="15" r="7" fill="none" stroke="#fff" strokeWidth="2.6" />
      <path d="M9.6 20.6 7.6 25.4l5.4-2.2z" fill="#fff" />
      <circle cx="16" cy="15" r="2.1" fill="#fff" />
      <circle cx="24.2" cy="7.8" r="1.7" fill="#fff" opacity=".9" />
    </svg>
  );
}

export function Logo({ size = 24 }: { size?: number }) {
  return <Link href="/" className="logo" aria-label={`${BRAND.name} home`}><LogoMark size={size} /><span style={{ letterSpacing: "-.03em", fontWeight: 600 }}>{BRAND.name}</span></Link>;
}

export function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <header className="nav">
      <div className="wrap nav-in">
        <Logo />
        <nav className="nav-links" aria-label="Primary">
          {LINKS.map(([t, h]) => <a key={h} href={h}>{t}</a>)}
        </nav>
        <div className="nav-cta">
          <Link href="/login" className="btn btn-ghost hide-m">Log in</Link>
          <Link href="/signup" className="btn btn-primary">Get started</Link>
          <button className="burger" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d={open ? "M5 5l14 14M19 5L5 19" : "M3 7h18M3 12h18M3 17h18"} /></svg>
          </button>
        </div>
      </div>
      <div className={`mobile-menu${open ? " open" : ""}`}>
        {LINKS.map(([t, h]) => <a key={h} href={h} onClick={() => setOpen(false)}>{t}</a>)}
        <Link href="/login">Log in</Link>
      </div>
    </header>
  );
}
