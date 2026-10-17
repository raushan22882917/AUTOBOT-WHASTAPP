"use client";
import { useEffect, useState } from "react";
import { Logo } from "../../_components/nav";

export default function Magic() {
  const [state, setState] = useState<"working" | "failed">("working"); const [mfa, setMfa] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) { setState("failed"); return; }
    void fetch("/api/v1/auth/magic-link/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).then(async (r) => {
      const j = (await r.json().catch(() => ({}))) as { mfa_required?: boolean; mfa_token?: string };
      if (r.ok && j.mfa_required) setMfa(j.mfa_token ?? null); else if (r.ok) window.location.href = "/dashboard"; else setState("failed");
    });
  }, []);
  return (
    <div className="auth"><div className="auth-card"><Logo />
      {mfa ? <form className="stack" onSubmit={async (e) => { e.preventDefault(); const r = await fetch("/api/v1/auth/login/mfa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mfa_token: mfa, code: new FormData(e.currentTarget).get("code") }) }); if (r.ok) window.location.href = "/dashboard"; else setErr("Invalid code"); }}><h1>Two-factor code</h1><input className="input" name="code" required autoFocus autoComplete="one-time-code" />{err && <p className="err" role="alert">{err}</p>}<button className="btn btn-primary">Verify</button></form>
        : state === "failed" ? <><h1>Link expired</h1><p className="sub">This sign-in link is invalid or has already been used.</p><a className="btn btn-primary" href="/login">Back to login</a></> : <h1>Signing you in…</h1>}
    </div></div>
  );
}
