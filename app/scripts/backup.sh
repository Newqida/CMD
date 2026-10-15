#!/bin/sh
# =============================================================
# cc-postgres backup script
# Runs inside the cc-app container (postgresql16-client is installed there).
# Two triggers:
#   1) the button in /settings → POST /api/backup/run → child_process.spawn(this script)
#   2) a systemd timer on the Proxmox host → docker exec cc-app /app/scripts/backup.sh
# Files are written to /backups (on the host: CMD_BACKUP_DIR).
# Retention: keep the last 2 (the third run deletes the oldest).
# =============================================================
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_LAST="${KEEP_LAST:-2}"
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

# --clean        — adds DROP before CREATE (for a clean restore)
# --no-owner     — no OWNER statements (easier to restore into another database)
# --no-acl       — no GRANT/REVOKE (portability)
# Pipe straight into gzip — no intermediate uncompressed file.
pg_dump --clean --no-owner --no-acl "$DB" | gzip -9 > "$DEST.tmp"
mv "$DEST.tmp" "$DEST"

SIZE=$(du -h "$DEST" | cut -f1)
echo "[backup] OK: ${DEST} (${SIZE})"

# Retention: keep only the last N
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
