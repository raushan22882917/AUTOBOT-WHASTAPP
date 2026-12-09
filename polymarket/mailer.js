// Transactional email over SMTP, no dependencies (net + tls). Settings:
//   SMTP_HOST  SMTP_PORT (587 = STARTTLS, 465 = TLS from the first byte; SMTP_SECURE=1 forces that on another port)  SMTP_USER  SMTP_PASS  MAIL_FROM="Polipredict <no-reply@your-domain>"
// The certificate is always verified. Unencrypted SMTP is refused, except SMTP_TLS=off for a server on this same machine (tests).
// Without SMTP_HOST and MAIL_FROM, email is OFF: password reset says so honestly instead of pretending to send.
const net = require("net");
const tls = require("tls");
const crypto = require("crypto");
const os = require("os");
const fs = require("fs");

const clean = (s) => String(s).replace(/[\r\n]+/g, " ").trim();                    // header values can never carry a line break (no header injection)
const address = (s) => (String(s).match(/<([^<>\s]+)>/) || [, String(s).trim()])[1];
const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
const wrap = (b64) => b64.replace(/.{1,76}/g, "$&\r\n");

function createReader(socket) {
  let buf = "", waiting = null, err = null;
  const feed = (c) => { buf += c.toString("utf8"); pump(); };
  const fail = (e) => { err = err || e; if (waiting) { const w = waiting; waiting = null; w.reject(err); } };
  function pump() {
    if (!waiting) return;
    const lines = buf.split("\r\n");
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {                                               // final line of a (possibly multi-line) reply
        const text = lines.slice(0, i + 1), w = waiting; waiting = null;
        buf = lines.slice(i + 1).join("\r\n");
        return w.resolve({ code: Number(lines[i].slice(0, 3)), lines: text });
      }
    }
  }
  socket.on("data", feed); socket.on("error", fail); socket.on("close", () => fail(new Error("connection closed")));
  return {
    next: () => new Promise((resolve, reject) => { if (err) return reject(err); waiting = { resolve, reject }; pump(); }),
    detach: () => { socket.off("data", feed); },
  };
}

module.exports = function createMailer({ log }) {
  const env = process.env;
  const HOST = env.SMTP_HOST || "", PORT = Number(env.SMTP_PORT) || 587, USER = env.SMTP_USER || "", PASS = env.SMTP_PASS || "", FROM = env.MAIL_FROM || "";
  const CA = env.SMTP_CA ? fs.readFileSync(env.SMTP_CA) : undefined;        // only for a mail server with a private certificate authority
  const IMPLICIT = PORT === 465 || env.SMTP_SECURE === "1";                  // TLS from the first byte (port 465, or SMTP_SECURE=1 for another port)
  const local = ["127.0.0.1", "localhost", "::1"].includes(HOST);
  const PLAIN_OK = env.SMTP_TLS === "off" && local;
  const configured = !!(HOST && FROM);

  async function send({ to, subject, text }) {
    if (!configured) throw Object.assign(new Error("email not configured"), { code: 503 });
    const rcpt = address(clean(to)), from = address(clean(FROM));
    if (!/^[^\s@<>]+@[^\s@<>]+$/.test(rcpt) || !/^[^\s@<>]+@[^\s@<>]+$/.test(from)) throw new Error("bad address");
    const message = [
      `From: ${clean(FROM)}`, `To: ${rcpt}`, `Subject: ${enc(clean(subject))}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@${from.split("@")[1]}>`, "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(String(text)).toString("base64")),
    ].join("\r\n");

    let socket = await new Promise((resolve, reject) => {
      const s = IMPLICIT ? tls.connect({ host: HOST, port: PORT, servername: HOST, ca: CA }) : net.connect({ host: HOST, port: PORT });
      const t = setTimeout(() => { s.destroy(); reject(new Error("smtp connect timeout")); }, 12_000);
      s.once(IMPLICIT ? "secureConnect" : "connect", () => { clearTimeout(t); resolve(s); });
      s.once("error", (e) => { clearTimeout(t); reject(e); });
    });
    const overall = setTimeout(() => socket.destroy(new Error("smtp timeout")), 25_000);
    try {
      let rd = createReader(socket);
      const cmd = async (line, ok) => {
        if (line !== null) socket.write(line + "\r\n");
        const r = await rd.next();
        if (!ok.includes(r.code)) throw new Error(`smtp ${r.code} after ${line === null ? "connect" : line.split(" ")[0]}`);
        return r;
      };
      await cmd(null, [220]);
      let ehlo = await cmd(`EHLO ${clean(os.hostname()) || "localhost"}`, [250]);
      if (!IMPLICIT) {
        if (PLAIN_OK) { /* same-machine test server: no TLS */ }
        else {
          if (!ehlo.lines.some((l) => /STARTTLS/i.test(l))) throw new Error("smtp server offers no STARTTLS; refusing to send credentials in clear text");
          await cmd("STARTTLS", [220]);
          rd.detach();
          socket = tls.connect({ socket, servername: HOST, ca: CA });                     // verifies the certificate against HOST
          await new Promise((res, rej) => { socket.once("secureConnect", res); socket.once("error", rej); });
          rd = createReader(socket);
          ehlo = await cmd(`EHLO ${clean(os.hostname()) || "localhost"}`, [250]);
        }
      }
      if (USER) {
        const mech = ehlo.lines.join(" ");
        if (/AUTH[^\r\n]*PLAIN/i.test(mech)) await cmd("AUTH PLAIN " + Buffer.from(`\0${USER}\0${PASS}`).toString("base64"), [235]);
        else if (/AUTH[^\r\n]*LOGIN/i.test(mech)) {
          await cmd("AUTH LOGIN", [334]); await cmd(Buffer.from(USER).toString("base64"), [334]); await cmd(Buffer.from(PASS).toString("base64"), [235]);
        } else throw new Error("smtp server offers no supported login method");
      }
      await cmd(`MAIL FROM:<${from}>`, [250]);
      await cmd(`RCPT TO:<${rcpt}>`, [250, 251]);
      await cmd("DATA", [354]);
      socket.write(message.replace(/^\./gm, "..") + "\r\n.\r\n");                 // dot-stuffing
      await cmd(null, [250]);
      socket.write("QUIT\r\n");
    } finally { clearTimeout(overall); socket.destroy(); }
  }
  return { configured, send, log };
};
