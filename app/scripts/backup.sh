#!/bin/sh
# =============================================================
# cc-postgres backup script
# Runs inside the cc-app container (postgresql-client is installed there).
# Two triggers:
#   1) the button in /settings → POST /api/backup/run → child_process.spawn(this script)
#   2) a systemd timer on the Proxmox host → docker exec cc-app /app/scripts/backup.sh
# Files are written to /backups (on the host: CMD_BACKUP_DIR).
# Retention: keep the last 2 (the third run deletes the oldest), or as many as the plan on the Backups page says —
# it writes its number into /backups/.keep, so the button and the timer keep to it as well.
# =============================================================
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_LAST="${KEEP_LAST:-$(cat "$BACKUP_DIR/.keep" 2>/dev/null || true)}"
case "$KEEP_LAST" in ''|0*|*[!0-9]*) KEEP_LAST=2 ;; esac
TS=$(date +%Y%m%d-%H%M%S)
DEST="${BACKUP_DIR}/command_center-${TS}.sql.gz"

if [ ! -d "$BACKUP_DIR" ]; then
  echo "ERROR: $BACKUP_DIR does not exist. Volume not mounted?" >&2
  exit 2
fi

# Credentials come from cc-app environment variables (DATABASE_URL is not parsed — taken one by one).
# pg_dump uses libpq, which needs PGHOST/PGUSER/PGDATABASE/PGPASSWORD.
export PGHOST="${PGHOST:-postgres}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-${POSTGRES_USER}}"
export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD}}"
DB="${POSTGRES_DB}"

echo "[backup] $(date -Iseconds) start: ${DEST}"

# The .tmp file is removed on any exit before it is renamed (failed dump, killed run).
trap 'rm -f "$DEST.tmp"' EXIT

# --clean            — adds DROP before CREATE (for a clean restore)
# --no-owner         — no OWNER statements (easier to restore into another database)
# --no-acl           — no GRANT/REVOKE (portability)
# --compress=gzip:9  — pg_dump compresses itself, so its exit code is not hidden behind a pipe
#                      (with `pg_dump | gzip` a failed dump still produced a valid .gz and passed)
pg_dump --clean --no-owner --no-acl --compress=gzip:9 -f "$DEST.tmp" "$DB"

# A complete plain dump ends with this line; anything else is truncated — keep the old backups.
if ! gzip -t "$DEST.tmp" || ! gzip -dc "$DEST.tmp" | tail -n 5 | grep -q 'PostgreSQL database dump complete'; then
  echo "ERROR: ${DEST}.tmp is not a complete dump — old backups kept" >&2
  exit 1
fi
mv "$DEST.tmp" "$DEST"

SIZE=$(du -h "$DEST" | cut -f1)
echo "[backup] OK: ${DEST} (${SIZE})"

# Retention: keep only the last N (runs only after a verified dump)
# ls -1t — sort by mtime, newest first
# tail -n +$((KEEP_LAST+1)) — skip the KEEP_LAST newest, delete the rest
TO_DELETE=$(ls -1t "${BACKUP_DIR}"/command_center-*.sql.gz 2>/dev/null | tail -n +$((KEEP_LAST + 1)) || true)
if [ -n "$TO_DELETE" ]; then
  echo "$TO_DELETE" | while IFS= read -r f; do
    echo "[backup] retention: removing $f"
    rm -f "$f"
  done
fi

# Current list after retention
echo "[backup] current backups:"
ls -1tlh "${BACKUP_DIR}"/command_center-*.sql.gz 2>/dev/null | awk '{print "  "$NF" ("$5")"}'
