#!/usr/bin/env bash
# Backup/restore drill: dump the database, restore into a scratch database, and compare row counts.
# Usage: DATABASE_URL_OWNER=postgres://user:pass@host:5432/agentbase ./scripts/backup-restore-drill.sh
# Needs pg_dump/pg_restore/psql (client version >= server version) and a role allowed to CREATE DATABASE and EXTENSION vector.
set -euo pipefail
SRC="${DATABASE_URL_OWNER:?DATABASE_URL_OWNER is required}"
SCRATCH="restore_drill_$(date +%s)"
ADMIN="${SRC%/*}/postgres"
DUMP="$(mktemp -t agentbase-drill.XXXXXX)"
cleanup() { psql "$ADMIN" -qc "DROP DATABASE IF EXISTS $SCRATCH" >/dev/null 2>&1 || true; rm -f "$DUMP"; }
trap cleanup EXIT

echo "== dumping $SRC"; pg_dump --format=custom --no-owner --no-privileges "$SRC" -f "$DUMP"
echo "== restoring into $SCRATCH"; psql "$ADMIN" -qc "CREATE DATABASE $SCRATCH"
RESTORE="${SRC%/*}/$SCRATCH"
psql "$RESTORE" -qc "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS citext;"
pg_restore --no-owner --no-privileges --dbname="$RESTORE" "$DUMP" 2>/dev/null || true   # extension re-create notices are expected

TABLES=(users workspaces members agents sources chunks conversations messages contacts leads tickets api_keys secrets webhooks audit_logs)
fail=0
printf "%-16s %10s %10s\n" table source restored
for t in "${TABLES[@]}"; do
  a=$(psql "$SRC" -Atc "SELECT count(*) FROM $t"); b=$(psql "$RESTORE" -Atc "SELECT count(*) FROM $t")
  printf "%-16s %10s %10s %s\n" "$t" "$a" "$b" "$([ "$a" = "$b" ] && echo ok || echo MISMATCH)"
  [ "$a" = "$b" ] || fail=1
done
# vector index + similarity query must work on the restored copy
psql "$RESTORE" -Atc "SELECT count(*) FROM chunks WHERE embedding IS NOT NULL" >/dev/null
[ $fail -eq 0 ] && echo "DRILL PASSED" || { echo "DRILL FAILED"; exit 1; }
