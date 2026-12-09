#!/usr/bin/env bash
# Run on YOUR computer:  ./deploy/deploy.sh user@host [domain]
# Needs: working SSH key login to the server, and sudo rights for that user.
set -euo pipefail
TARGET="${1:?usage: deploy.sh user@host [domain]}"; DOMAIN="${2:-}"
cd "$(dirname "$0")/.."
echo "Uploading to $TARGET ..."
rsync -az --delete --exclude-from=deploy/rsync-exclude ./ "$TARGET:/tmp/expiry-radar-src/"
echo "Installing / updating (you may be asked for the sudo password) ..."
ssh -t "$TARGET" "sudo DOMAIN='$DOMAIN' bash /tmp/expiry-radar-src/deploy/setup-server.sh && rm -rf /tmp/expiry-radar-src"
