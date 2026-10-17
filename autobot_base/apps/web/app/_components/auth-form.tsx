"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Logo } from "./nav";

type Err = { error?: { message?: string; details?: { message: string }[] } } | null;
const msg = (j: Err) => j?.error?.details?.[0]?.message ?? j?.error?.message ?? "Something went wrong";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [info, setInfo] = useState<string | null>(null);
  const [mfa, setMfa] = useState<string | null>(null);
  const signup = mode === "signup";

  async function post(path: string, body: unknown) { return fetch(`/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(null); setInfo(null);
    const f = new FormData(e.currentTarget);
    if (mfa) {
      const res = await post("/auth/login/mfa", { mfa_token: mfa, code: String(f.get("code")).trim() });
      if (res.ok) { window.location.href = "/dashboard"; return; }
      setError(msg((await res.json().catch(() => null)) as Err)); setBusy(false); return;
    }
    const res = await post(`/auth/${mode}`, { email: f.get("email"), password: f.get("password"), ...(signup ? { name: f.get("name") } : {}) });
    const j = (await res.json().catch(() => null)) as (Err & { mfa_required?: boolean; mfa_token?: string }) | null;
    if (res.ok && j?.mfa_required && j.mfa_token) { setMfa(j.mfa_token); setBusy(false); return; }
    if (res.ok) { window.location.href = "/dashboard"; return; }
    setError(msg(j)); setBusy(false);
  }

  async function magic(e: FormEvent) {
    e.preventDefault(); const email = (document.querySelector('input[name="email"]') as HTMLInputElement | null)?.value;
    if (!email) { setError("Enter your email first"); return; }
    setBusy(true); setError(null);
    const res = await post("/auth/magic-link", { email }); setBusy(false);
    if (res.ok) setInfo("If an account exists for that email, a sign-in link is on its way."); else setError(msg((await res.json().catch(() => null)) as Err));
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={onSubmit}>
        <Logo />
        <h1>{mfa ? "Two-factor code" : signup ? "Create your account" : "Welcome back"}</h1>
        <p className="sub">{mfa ? "Enter the 6-digit code from your authenticator app, or a backup code." : signup ? "Start building your first agent." : "Log in to your workspace."}</p>
        {mfa ? <label className="field">Code<input className="input" name="code" autoComplete="one-time-code" inputMode="numeric" required autoFocus /></label> : <>
          {signup && <label className="field">Name<input className="input" name="name" autoComplete="name" /></label>}
          <label className="field">Email<input className="input" name="email" type="email" required autoComplete="email" /></label>
          <label className="field">Password<input className="input" name="password" type="password" required minLength={signup ? 10 : 1} autoComplete={signup ? "new-password" : "current-password"} />{signup && <span style={{ fontSize: 12 }}>At least 10 characters.</span>}</label>
        </>}
        {error && <p role="alert" className="err">{error}</p>}
        {info && <p role="status" style={{ color: "var(--ok)", fontSize: 13 }}>{info}</p>}
        <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? "Please wait…" : mfa ? "Verify" : signup ? "Sign up" : "Log in"}</button>
        {!signup && !mfa && <button type="button" className="btn btn-ghost" onClick={magic} disabled={busy}>Email me a sign-in link</button>}
        {!mfa && <p className="alt">{signup ? <>Already have an account? <Link href="/login">Log in</Link></> : <>New here? <Link href="/signup">Create an account</Link></>}</p>}
      </form>
    </div>
  );
}
