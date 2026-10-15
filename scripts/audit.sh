#!/usr/bin/env bash
# Command-Center infrastructure audit.
# Loads .env and generates inventory.json from the Proxmox API (+ instance names from Prometheus).
#
# Usage:
#   scripts/audit.sh                 # writes ./inventory.json
#   INVENTORY_PATH=/tmp/x.json scripts/audit.sh
#
# Idempotent: host/external/prometheus/power are kept, nodes[]/vlans[]
# are regenerated from the live infrastructure.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
else
  echo "[audit] warning: $ENV_FILE not found — taking variables from the environment" >&2
fi

command -v python3 >/dev/null || { echo "[audit] python3 is required" >&2; exit 1; }

exec python3 "$ROOT/scripts/audit.py"
