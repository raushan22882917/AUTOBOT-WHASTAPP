"use client";
import { useEffect, useState } from "react";

/** The site sets only strictly-necessary cookies (session). The banner records the choice for any optional embeds you add later. */
export function Consent() {
  const [show, setShow] = useState(false);
  useEffect(() => { try { setShow(!localStorage.getItem("ab_consent")); } catch { /* storage blocked */ } }, []);
  if (!show) return null;
  const set = (v: string) => { try { localStorage.setItem("ab_consent", v); } catch { /* ignore */ } setShow(false); };
  return <div className="banner" role="dialog" aria-label="Cookie notice"><span style={{ flex: 1 }}>We use only strictly necessary cookies to keep you signed in. <a href="/legal/privacy" style={{ textDecoration: "underline" }}>Privacy</a></span><button className="btn btn-ghost btn-sm" onClick={() => set("necessary")}>Decline optional</button><button className="btn btn-primary btn-sm" onClick={() => set("all")}>OK</button></div>;
}
