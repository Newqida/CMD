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
[[ -n "${ADMIN_PASSWORD:-}" ]] || die "there is no ADMIN_PASSWORD in .env to sign in with — get a command in Settings → Agents and run it on this machine"

BASE="http://127.0.0.1:${CMD_PORT:-48000}"
HUB="${CMD_HTTP_URL:-${NEXTAUTH_URL:-$BASE}}"
# Signing in goes where the site is: on the hub's own HTTPS the plain port only sends people on. The certificate
# is not checked — this is the loopback, and the hub on the other end is the one this script belongs to.
WEB="$BASE"; case "${NEXTAUTH_URL:-}" in https://*:"${CMD_HTTPS_PORT:-48443}") WEB="https://127.0.0.1:${CMD_HTTPS_PORT:-48443}" ;; esac
JAR="$(mktemp)"; trap 'rm -f "$JAR"' EXIT

printf '  waiting for CMD to answer'
for _ in $(seq 1 60); do
  [[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/health" || true)" == "200" ]] && { echo " — it does"; break; }
  printf '.'; sleep 2
done
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/health" || true)" == "200" ]] || die "CMD does not answer on $BASE"

csrf="$(curl -ks -c "$JAR" "$WEB/api/auth/csrf" | python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])')"
curl -ks -o /dev/null -b "$JAR" -c "$JAR" -X POST \
  --data-urlencode "csrfToken=$csrf" \
  --data-urlencode "username=${ADMIN_USERNAME:-admin}" \
  --data-urlencode "password=${ADMIN_PASSWORD}" \
  "$WEB/api/auth/callback/credentials"
grep -q 'session-token' "$JAR" || die "could not sign in as ${ADMIN_USERNAME:-admin} — check ADMIN_PASSWORD in .env"

# One use, one hour: the invitation is handed to the agent in the next line and is of no use to anyone after.
token="$(curl -ks -b "$JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"label\":\"the machine CMD runs on\",\"maxUses\":1,\"hours\":1}" \
  "$WEB/api/agents/tokens" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("token",""))')"
[[ -n "$token" ]] || die "CMD did not give out an invitation — is this account an admin?"

# The same agent, by the installer this machine understands: launchd on a Mac, systemd on Linux. The
# enrolment itself — the invitation, the token, the certificate — is the binary's work and the same here.
INSTALLER="agent/install.sh"
[[ "$(uname -s)" == "Darwin" ]] && INSTALLER="agent/install-macos.sh"
[[ -x "$INSTALLER" ]] || die "$INSTALLER is missing — this is not a complete installation folder"

# A server is enrolled by being handed a binary, and on a fresh install there is none: agent/dist is
# build output, so it is neither in the repository nor copied into the installation, and the agent
# installer stopped with "no binary for this architecture in dist/ — run ./build.sh first". Every server
# this hub enrols later needs those binaries too (Settings → Agents hands out the same files), so this
# builds the one for this machine rather than leaving it as a step to remember. Go is not needed: build.sh
# falls back to a container, and on the machine CMD runs on there is always Docker.
ARCH="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"
OS="linux"; [[ "$(uname -s)" == "Darwin" ]] && OS="darwin"
if ! ls agent/dist/cmd-agent-*-"$OS-$ARCH" >/dev/null 2>&1; then
  note "no agent binary for $OS/$ARCH yet — building it (agent/build.sh; the first run pulls a Go image)"
  ( cd agent && ./build.sh "$ARCH" "$OS" ) \
    || die "could not build the agent for $OS/$ARCH — run 'cd agent && ./build.sh $ARCH $OS' by hand, then this script again"
fi

# Metrics are the default (--metrics push), and they need vmagent, which is not our code and not in the
# repository either — agent/install.sh looks for it in the same dist/ and otherwise says "no vmagent in
# dist/ for this architecture". Fetched here for the same reason the agent is built here: the machine CMD
# runs on is the one place that has Docker, and the image is where this comes from rather than a 150 MB
# download. A failure is not fatal: the agent goes in and reports inventory, only without metrics.
if [[ "$METRICS" != "none" ]] && ! ls agent/dist/vmagent-*-"$OS-$ARCH" >/dev/null 2>&1; then
  note "no vmagent for $OS/$ARCH yet — fetching it (agent/fetch-vmagent.sh, from the container image)"
  ( cd agent && ./fetch-vmagent.sh "$ARCH" "$OS" ) \
    || note "could not fetch vmagent — enrolling without metrics; run 'cd agent && ./fetch-vmagent.sh $ARCH $OS' and this script again"
fi

# The agent installs system-wide — /opt/cmd-agent, a systemd unit or a launchd job — so its installer
# wants root, while install.sh and this script run as whoever started them. Root is raised here, for
# that one command: signing in and making the invitation are the admin's business, not the machine's.
AS_ROOT=""
if [[ "$(id -u)" -ne 0 ]]; then
  command -v sudo >/dev/null || die "installing the agent needs root and there is no sudo here — run this script as root"
  AS_ROOT="sudo"
  sudo -n true 2>/dev/null || note "sudo will ask for your password: the agent is a system service"
fi
note "connecting this machine to $HUB"
# CMD_AGENT_VPN=0: this machine IS the end of the private link, and a tunnel from it to itself would only
# route its own reports out through the public endpoint and back. It is said in the agent's settings, so
# a later re-enrolment keeps to it as well.
# No question about the web terminal in the middle of installing the hub: it is a command of its own for later.
quiet=(); [[ "$OS" == linux ]] && quiet=(--no-terminal)
$AS_ROOT env CMD_AGENT_VPN=0 "$INSTALLER" --hub "$HUB" --token "$token" --metrics "$METRICS" ${quiet[@]+"${quiet[@]}"}
