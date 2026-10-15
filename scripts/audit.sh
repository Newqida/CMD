#!/usr/bin/env bash
# Command-Center infrastructure audit.
# Загружает .env и генерирует inventory.json из Proxmox API (+ instance-имена из Prometheus).
#
# Использование:
#   scripts/audit.sh                 # пишет ./inventory.json
#   INVENTORY_PATH=/tmp/x.json scripts/audit.sh
#
# Идемпотентен: host/external/prometheus/power сохраняются, nodes[]/vlans[]
# перегенерируются из живой инфраструктуры.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
else
  echo "[audit] предупреждение: $ENV_FILE не найден — беру переменные из окружения" >&2
fi

command -v python3 >/dev/null || { echo "[audit] нужен python3" >&2; exit 1; }

exec python3 "$ROOT/scripts/audit.py"
