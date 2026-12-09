#!/bin/sh
# Polipredict backup: every user, subscription, payment-ledger and session-secret file, plus billing.env.
# Run on the server. Schedule:  15 2,14 * * * /opt/expiry-radar/deploy/backup.sh >> /var/log/polipredict-backup.log 2>&1
# Keeps the newest 20. Backups on the same disk do NOT survive losing the disk: set BACKUP_REMOTE=user@host:/path to also rsync them off-server.
set -eu
umask 077
VOL="${VOLUME:-expiry-radar_radar-data}"
DEST="${BACKUP_DIR:-/root/polipredict-backups}"
ENVFILE="${ENV_FILE:-/opt/expiry-radar/deploy/billing.env}"
KEEP="${KEEP:-20}"
STAMP=$(date +%Y-%m-%d-%H%M)
mkdir -p "$DEST"; chmod 700 "$DEST"

nice -n 19 docker run --rm -v "$VOL":/data:ro -v "$DEST":/out alpine tar czf "/out/data-$STAMP.tgz" -C /data .
# a backup that cannot be read back is not a backup
tar tzf "$DEST/data-$STAMP.tgz" | grep -q "users.json" || { echo "$(date -Is) BACKUP FAILED: users.json missing from archive" >&2; rm -f "$DEST/data-$STAMP.tgz"; exit 1; }
chmod 600 "$DEST/data-$STAMP.tgz"
[ -f "$ENVFILE" ] && cp "$ENVFILE" "$DEST/billing.env-$STAMP"

ls -1t "$DEST"/data-*.tgz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -1t "$DEST"/billing.env-* 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
[ -n "${BACKUP_REMOTE:-}" ] && rsync -a "$DEST"/ "$BACKUP_REMOTE"/
echo "$(date -Is) backup ok: data-$STAMP.tgz ($(du -h "$DEST/data-$STAMP.tgz" | cut -f1)), $(ls -1 "$DEST" | wc -l) files kept"
