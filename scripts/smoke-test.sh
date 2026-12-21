#!/usr/bin/env bash
# Checks a running CMD from the outside: health, sign-in, what is closed without a session.
#   scripts/smoke-test.sh [base URL] [env file]      default: http://127.0.0.1:${CMD_PORT:-8080} and ./.env
# Sign-in checks use SMOKE_USER / SMOKE_PASSWORD (environment) or else ADMIN_USERNAME / ADMIN_PASSWORD from the env
# file; without a password they are skipped (ADMIN_PASSWORD is meant to be removed after the first sign-in).
# Used by CI after a fresh install.sh; also handy after an upgrade. Exit code 1 — something failed.
set -uo pipefail

ENV_FILE="${2:-.env}"
[[ -r "$ENV_FILE" ]] || { echo "cannot read $ENV_FILE" >&2; exit 2; }
set -a; . "$ENV_FILE"; set +a
BASE="${1:-http://127.0.0.1:${CMD_PORT:-8080}}"
# people are on the hub's own HTTPS when the site has it; machines stay on the plain port (nginx/web.sh)
WEB="$BASE"; case "${NEXTAUTH_URL:-}" in https://*:"${CMD_HTTPS_PORT:-48443}") WEB="https://127.0.0.1:${CMD_HTTPS_PORT:-48443}" ;; esac
JAR="$(mktemp)"; trap 'rm -f "$JAR"' EXIT
fails=0
check() {   # name, expected, actual
  if [[ "$2" == "$3" ]]; then printf '  ok    %s\n' "$1"; else printf '  FAIL  %s: expected %s, got %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}
code() { curl -ks -o /dev/null -w '%{http_code}' "$@"; }

echo "CMD at $BASE"
health="$(curl -ks "$BASE/api/health")"
check "health answers" "200" "$(code "$BASE/api/health")"
check "database up" "up" "$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("db"))' "$health" 2>/dev/null)"
check "migrations applied" "ok" "$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("schema"))' "$health" 2>/dev/null)"
check "status ok or degraded" "yes" "$(python3 -c 'import json,sys; print("yes" if json.loads(sys.argv[1]).get("status") in ("ok","degraded") else "no")' "$health" 2>/dev/null)"
check "login page" "200" "$(code "$WEB/login")"
if [[ "$WEB" != "$BASE" ]]; then
  check "http sends people to HTTPS" "307" "$(code "$BASE/login")"
  check "http does not take a sign-in" "307" "$(code -X POST "$BASE/api/auth/callback/credentials")"
fi
check "metrics for Prometheus" "200" "$(code "$BASE/api/metrics")"

check "live data closed without a session" "401" "$(code "$WEB/api/agg/all")"
check "Host: localhost gives no access" "401" "$(code -H 'Host: localhost' "$BASE/api/sync/snapshot")"
check "snapshot upload needs its token" "401" "$(code -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/api/sync/snapshot")"

SMOKE_USER="${SMOKE_USER:-${ADMIN_USERNAME:-}}"; SMOKE_PASSWORD="${SMOKE_PASSWORD:-${ADMIN_PASSWORD:-}}"
if [[ -z "$SMOKE_PASSWORD" ]]; then
  echo "  skip  sign-in checks (no SMOKE_PASSWORD and no ADMIN_PASSWORD in $ENV_FILE)"
  if [[ "$fails" -gt 0 ]]; then echo "$fails check(s) failed"; exit 1; fi
  echo "all checks passed"; exit 0
fi
# sign in as the admin (on a fresh install the first sign-in creates the account)
csrf="$(curl -ks -c "$JAR" "$WEB/api/auth/csrf" | python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])')"
curl -ks -o /dev/null -b "$JAR" -c "$JAR" -X POST \
  --data-urlencode "csrfToken=$csrf" --data-urlencode "username=$SMOKE_USER" --data-urlencode "password=$SMOKE_PASSWORD" \
  "$WEB/api/auth/callback/credentials"
check "admin signs in" "yes" "$(grep -q 'session-token' "$JAR" && echo yes || echo no)"
check "live data with a session" "200" "$(code -b "$JAR" "$WEB/api/agg/all")"
check "admin-only list with a session" "200" "$(code -b "$JAR" "$WEB/api/users")"

if [[ "$fails" -gt 0 ]]; then echo "$fails check(s) failed"; exit 1; fi
echo "all checks passed"
