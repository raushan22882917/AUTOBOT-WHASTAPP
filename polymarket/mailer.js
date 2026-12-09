// Transactional email over an HTTPS API (Resend-compatible: POST /emails with a Bearer key). No SDK, no SMTP.
//   RESEND_API_KEY=re_...   MAIL_FROM="Polipredict <no-reply@your-verified-domain>"   (MAIL_API overridable for tests)
// Without both, email is OFF: password reset says so honestly instead of pretending to send.
module.exports = function createMailer({ log }) {
  const env = process.env;
  const KEY = env.RESEND_API_KEY || "", FROM = env.MAIL_FROM || "";
  const API = (env.MAIL_API || "https://api.resend.com").replace(/\/$/, "");
  const configured = !!(KEY && FROM);
  async function send({ to, subject, text }) {
    if (!configured) throw Object.assign(new Error("email not configured"), { code: 503 });
    const r = await fetch(API + "/emails", {
      method: "POST", headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], subject, text }), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error("mail provider " + r.status);
  }
  return { configured, send, log };
};
