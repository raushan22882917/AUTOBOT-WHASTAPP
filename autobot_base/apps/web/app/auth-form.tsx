"use client";
import { useState, type FormEvent } from "react";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const res = await fetch(`/api/v1/auth/${mode}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: f.get("email"), password: f.get("password") }),
    });
    if (res.ok) {
      window.location.href = "/dashboard";
      return;
    }
    const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    setError(j?.error?.message ?? "Something went wrong");
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem" }}>
      <h1>{mode === "login" ? "Log in" : "Create your account"}</h1>
      <label>Email<input name="email" type="email" required autoComplete="email" style={{ display: "block", width: "100%" }} /></label>
      <label>Password<input name="password" type="password" required minLength={mode === "signup" ? 10 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} style={{ display: "block", width: "100%" }} /></label>
      {error && <p role="alert" style={{ color: "#b00020" }}>{error}</p>}
      <button type="submit" disabled={busy}>{mode === "login" ? "Log in" : "Sign up"}</button>
    </form>
  );
}
