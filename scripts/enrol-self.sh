#!/usr/bin/env bash
# The machine CMD runs on is a server too — this enrols it into its own CMD.
#
#   scripts/enrol-self.sh                 # from the installation folder, reads .env
#   scripts/enrol-self.sh --metrics none  # inventory only, no vmagent
#
# Why it exists: every other server is enrolled with an invitation made in Settings → Agents, and the one
# machine whose address is never in doubt — the one CMD itself is installed on — had to go through the
# same dance by hand. It is called by install.sh at the end of a fresh install, and can be run again later.
#
# It takes the admin out of .env, signs in the way a browser would, makes a one-time invitation through
# the ordinary API and hands it to agent/install.sh. Nothing here bypasses a check: the hub cannot tell
# this agent from any other, and revoking it in Settings works exactly the same.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"

METRICS="push"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --metrics) METRICS="${2:-push}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

[[ -f .env ]] || die "no .env here — run this from the installation folder (/opt/command-center)"
set -a; . ./.env; set +a
[[ -n "${ADMIN_PASSWORD:-}" ]] || die "ADMIN_PASSWORD is not in .env (deleted after the first sign-in, as it should be) — make an invitation in Settings → Agents and run agent/install.sh with it"

BASE="http://127.0.0.1:${CMD_PORT:-48000}"
HUB="${NEXTAUTH_URL:-$BASE}"
JAR="$(mktemp)"; trap 'rm -f "$JAR"' EXIT

printf '  waiting for CMD to answer'
for _ in $(seq 1 60); do
  [[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/health" || true)" == "200" ]] && { echo " — it does"; break; }
  printf '.'; sleep 2
done
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/health" || true)" == "200" ]] || die "CMD does not answer on $BASE"

csrf="$(curl -s -c "$JAR" "$BASE/api/auth/csrf" | python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])')"
curl -s -o /dev/null -b "$JAR" -c "$JAR" -X POST \
  --data-urlencode "csrfToken=$csrf" \
  --data-urlencode "username=${ADMIN_USERNAME:-admin}" \
  --data-urlencode "password=${ADMIN_PASSWORD}" \
  "$BASE/api/auth/callback/credentials"
grep -q 'session-token' "$JAR" || die "could not sign in as ${ADMIN_USERNAME:-admin} — check ADMIN_PASSWORD in .env"

# One use, one hour: the invitation is handed to the agent in the next line and is of no use to anyone after.
token="$(curl -s -b "$JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"label\":\"the machine CMD runs on\",\"maxUses\":1,\"hours\":1}" \
  "$BASE/api/agents/tokens" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))')"
[[ -n "$token" ]] || die "CMD did not give out an invitation — is this account an admin?"
note "invitation made: one use, valid an hour"

# The same agent, by the installer this machine understands: launchd on a Mac, systemd on Linux. The
# enrolment itself — the invitation, the token, the certificate — is the binary's work and the same here.
INSTALLER="agent/install.sh"
[[ "$(uname -s)" == "Darwin" ]] && INSTALLER="agent/install-macos.sh"
[[ -x "$INSTALLER" ]] || die "$INSTALLER is missing — this is not a complete installation folder"
note "installing the agent on this machine, hub $HUB"
"$INSTALLER" --hub "$HUB" --token "$token" --metrics "$METRICS"
note "done — this machine now appears in CMD like any other server (Settings → Agents)"
