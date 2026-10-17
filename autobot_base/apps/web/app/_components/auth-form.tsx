"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Logo } from "./nav";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError(null);
    const f = new FormData(e.currentTarget);
    const res = await fetch(`/api/v1/auth/${mode}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: f.get("email"), password: f.get("password"), ...(signup ? { name: f.get("name") } : {}) }),
    });
    if (res.ok) { window.location.href = "/dashboard"; return; }
    const j = (await res.json().catch(() => null)) as { error?: { message?: string; details?: { message: string }[] } } | null;
    setError(j?.error?.details?.[0]?.message ?? j?.error?.message ?? "Something went wrong");
    setBusy(false);
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={onSubmit}>
        <Logo />
        <h1>{signup ? "Create your account" : "Welcome back"}</h1>
        <p className="sub">{signup ? "Start building your first agent." : "Log in to your workspace."}</p>
        {signup && <label className="field">Name<input className="input" name="name" autoComplete="name" /></label>}
        <label className="field">Email<input className="input" name="email" type="email" required autoComplete="email" /></label>
        <label className="field">Password<input className="input" name="password" type="password" required minLength={signup ? 10 : 1} autoComplete={signup ? "new-password" : "current-password"} />{signup && <span style={{ fontSize: 12 }}>At least 10 characters.</span>}</label>
        {error && <p role="alert" className="err">{error}</p>}
        <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? "Please wait…" : signup ? "Sign up" : "Log in"}</button>
        <p className="alt">{signup ? <>Already have an account? <Link href="/login">Log in</Link></> : <>New here? <Link href="/signup">Create an account</Link></>}</p>
      </form>
    </div>
  );
}
