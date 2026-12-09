#!/usr/bin/env bash
# Runs ON the server (Debian/Ubuntu), as root. Idempotent: safe to re-run for every update.
#   sudo DOMAIN=radar.example.com bash setup-server.sh      # HTTPS via Let's Encrypt (recommended)
#   sudo bash setup-server.sh                                # no domain -> plain HTTP on :80 (logins are NOT encrypted!)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/expiry-radar; DATA=/var/lib/expiry-radar; DOMAIN="${DOMAIN:-}"
export DEBIAN_FRONTEND=noninteractive
say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

say "Packages"
apt-get update -y
apt-get install -y curl ca-certificates rsync ufw unattended-upgrades gnupg apt-transport-https
echo 'APT::Periodic::Update-Package-Lists "1"; APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades   # automatic security updates

say "Node.js 20"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

say "Service user + folders (code is read-only to the app; data is private to it)"
id radar >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin radar
mkdir -p "$APP" "$DATA"
rsync -a --delete --exclude data/ "$SRC"/ "$APP"/
chown -R root:root "$APP"; chmod -R go-w "$APP"
chown radar:radar "$DATA"; chmod 700 "$DATA"

say "Config"
cat > /etc/expiry-radar.env <<ENV
NODE_ENV=production
PORT=3000
HOST=127.0.0.1
TRUST_PROXY=1
DATA_DIR=$DATA
ENV
chown root:radar /etc/expiry-radar.env; chmod 640 /etc/expiry-radar.env
install -m 644 "$APP/deploy/expiry-radar.service" /etc/systemd/system/expiry-radar.service
systemctl daemon-reload
systemctl enable expiry-radar >/dev/null
systemctl restart expiry-radar

say "Caddy reverse proxy (automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y && apt-get install -y caddy
fi
if [ -n "$DOMAIN" ]; then
  cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	header -Server
	request_body {
		max_size 16KB
	}
	reverse_proxy 127.0.0.1:3000
}
CADDY
else
  cat > /etc/caddy/Caddyfile <<CADDY
:80 {
	header -Server
	request_body {
		max_size 16KB
	}
	reverse_proxy 127.0.0.1:3000
}
CADDY
  echo "WARNING: no DOMAIN given -> served over plain HTTP. Passwords and session cookies travel unencrypted."
fi
systemctl enable caddy >/dev/null; systemctl reload caddy || systemctl restart caddy

say "Firewall (only SSH, 80, 443 reach the machine; the app itself listens on 127.0.0.1)"
if [ "${SKIP_UFW:-0}" != 1 ]; then
  SSH_PORT="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"; SSH_PORT="${SSH_PORT:-22}"
  ufw default deny incoming; ufw default allow outgoing
  ufw allow "${SSH_PORT}/tcp"; ufw allow 80/tcp; ufw allow 443/tcp
  ufw --force enable
fi

say "Checks"
sleep 2
systemctl is-active expiry-radar
curl -fsS http://127.0.0.1:3000/api/preview | head -c 160; echo
for u in https://gamma-api.polymarket.com/markets?limit=1 https://clob.polymarket.com/time "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1"; do
  printf '%-75s -> HTTP %s\n' "${u:0:75}" "$(curl -s -o /dev/null -w '%{http_code}' -m 10 "$u")"
done
echo "(If the Binance line is not 200 — e.g. 451 — this server's region is blocked; predictions need a non-US region.)"
if [ -n "$DOMAIN" ]; then URL="https://$DOMAIN"; else URL="http://<this-server-IP>"; fi
echo; echo "Done. Open: $URL"
echo "Logs:   journalctl -u expiry-radar -f"
