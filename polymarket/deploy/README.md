# Deploying Expiry Radar

## Shared Docker server (what polipredict.autobot360.com uses)
The server already runs many Docker apps behind one Caddy container. Expiry Radar is one more container:

1. `deploy/docker-compose.yml` builds the image from `Dockerfile` and joins the existing `digitalocean_internal` network (no published ports).
2. Add `deploy/Caddyfile.snippet` to the shared Caddy's config and reload it. Caddy then gets the HTTPS certificate itself.
3. Accounts, the session secret and the prediction log live in the `radar-data` Docker volume (survives rebuilds).

```bash
rsync -az --exclude-from=.dockerignore ./ root@SERVER:/opt/expiry-radar/
ssh root@SERVER 'cd /opt/expiry-radar/deploy && docker compose up -d --build'
```
Container hardening: non-root user, read-only filesystem, all capabilities dropped, no-new-privileges, 256 MB / 0.5 CPU cap.
`TRUST_PROXY=1` is safe only because nothing but Caddy can reach the container.

## Fresh single-purpose VPS (`standalone/`)
`standalone/deploy.sh user@host domain` installs Node, a hardened systemd service, Caddy and a firewall.
**Do not run it on a server that already hosts other apps** — it installs its own Caddy on ports 80/443.

## Security layers
scrypt password hashing · signed `__Host-` Secure/HttpOnly cookies · CSRF origin check · strict CSP, HSTS and other headers ·
per-IP / per-user / per-account rate limits and lockouts · logout revokes all sessions · private data volume · sandboxed container.

## Billing (Razorpay: ₹100 first day, then ₹299/week)

Billing is **off until `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set** — otherwise the app stays free. A webhook is optional: without one, the server asks Razorpay for each subscription's status when a user's access is about to end. To turn it on, create `deploy/billing.env` **on the server only** (it is git-ignored and must never be committed):

```
RAZORPAY_KEY_ID=rzp_test_xxx          # start with test keys, switch to rzp_live_ after testing
RAZORPAY_KEY_SECRET=xxx
RAZORPAY_WEBHOOK_SECRET=xxx           # you choose it; paste the same value in the Razorpay dashboard
FREE_EMAILS=you@example.com           # accounts that skip the paywall (comma-separated)
SMTP_HOST=smtp.example.com SMTP_PORT=587 SMTP_USER=... SMTP_PASS=...   # password-reset email (587 = STARTTLS, 465 = TLS; SMTP_SECURE=1 for TLS on another port)
MAIL_FROM="Polipredict <no-reply@yourdomain.com>"
CONTACT_EMAIL=support@yourdomain.com  # shown on /contact, /terms, /privacy, /refund (Razorpay requires it)
BUSINESS_NAME=Your registered name
```

In the Razorpay dashboard add a webhook to `https://polipredict.autobot360.com/api/razorpay/webhook` with events `subscription.authenticated, activated, charged, pending, halted, cancelled, completed`. Then `docker compose -p expiry-radar up -d --build`.
When syncing code with rsync `--delete`, exclude `deploy/billing.env`, or it is deleted.

## Backups and restore
`deploy/backup.sh` archives the data volume (users, subscriptions, billing ledger, session secret, track record) and `billing.env`
into `/root/polipredict-backups/` (mode 700), verifies the archive, and keeps the newest 20. Cron on the server runs it at 02:15 and 14:15.
Set `BACKUP_REMOTE=user@host:/path` in the cron line to also copy them off the server — a backup on the same disk is lost with the disk.

Restore (stop the app first so nothing overwrites the files):
```
cd /opt/expiry-radar/deploy && docker compose -p expiry-radar stop
docker run --rm -v expiry-radar_radar-data:/data -v /root/polipredict-backups:/in alpine sh -c 'rm -rf /data/* && tar xzf /in/data-YYYY-MM-DD-HHMM.tgz -C /data && chown -R 1000:1000 /data'
docker compose -p expiry-radar start
```
Test a restore on a copy before you need it.
