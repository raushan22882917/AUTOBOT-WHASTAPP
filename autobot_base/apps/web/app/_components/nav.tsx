"use client";
import Link from "next/link";
import { useState } from "react";

const LINKS = [["Platform", "#platform"], ["How it works", "#how"], ["Capabilities", "#capabilities"], ["India", "#india"], ["Pricing", "#pricing"], ["FAQ", "#faq"]] as const;

export function Logo() {
  return <Link href="/" className="logo"><i aria-hidden /> Agentbase</Link>;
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
