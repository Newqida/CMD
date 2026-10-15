#!/bin/sh
# =============================================================
# cc-postgres backup script
# Запускается из cc-app контейнера (есть postgresql16-client).
# Два триггера:
#   1) Ручная кнопка в /settings → POST /api/backup/run → child_process.spawn(этот скрипт)
#   2) systemd timer на Proxmox-хосте → docker exec cc-app /app/scripts/backup.sh
# Файлы пишутся в /backups (host: /pool/Backups/cmd-postgres/).
# Retention: keep last 2 (третий push удаляет самый старый).
# =============================================================
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_LAST="${KEEP_LAST:-2}"
TS=$(date +%Y%m%d-%H%M%S)
DEST="${BACKUP_DIR}/command_center-${TS}.sql.gz"

if [ ! -d "$BACKUP_DIR" ]; then
  echo "ERROR: $BACKUP_DIR не существует. Volume не примонтирован?" >&2
  exit 2
fi

# Pull credentials из переменных окружения cc-app (DATABASE_URL не парсим — берём по отдельности).
# pg_dump использует libpq, ему нужны PGHOST/PGUSER/PGDATABASE/PGPASSWORD.
export PGHOST="${PGHOST:-postgres}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-${POSTGRES_USER}}"
export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD}}"
DB="${POSTGRES_DB}"

echo "[backup] $(date -Iseconds) start: ${DEST}"

# --clean        — добавляет DROP перед CREATE (для чистого restore)
# --no-owner     — без OWNER инструкций (легче восстанавливать в другую БД)
# --no-acl       — без GRANT/REVOKE (для портабельности)
# Pipe в gzip напрямую — не пишем промежуточный несжатый файл.
pg_dump --clean --no-owner --no-acl "$DB" | gzip -9 > "$DEST.tmp"
mv "$DEST.tmp" "$DEST"

SIZE=$(du -h "$DEST" | cut -f1)
echo "[backup] OK: ${DEST} (${SIZE})"

# Retention: оставить только N последних
# ls -1t — сортировка по mtime, новые сверху
# tail -n +$((KEEP_LAST+1)) — пропустить KEEP_LAST верхних, остальное на удаление
TO_DELETE=$(ls -1t "${BACKUP_DIR}"/command_center-*.sql.gz 2>/dev/null | tail -n +$((KEEP_LAST + 1)) || true)
if [ -n "$TO_DELETE" ]; then
  echo "$TO_DELETE" | while IFS= read -r f; do
    echo "[backup] retention: удаляю $f"
    rm -f "$f"
  done
fi

# Текущий список после retention
echo "[backup] текущие бэкапы:"
ls -1tlh "${BACKUP_DIR}"/command_center-*.sql.gz 2>/dev/null | awk '{print "  "$NF" ("$5")"}'
