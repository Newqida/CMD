#!/usr/bin/env bash
# cmd-agent-update — brings this server's CMD agent up to what its hub serves. Run as root:
#
#   cmd-agent-update              update now, when the hub has something newer
#   cmd-agent-update --check      only say whether it does (exit 10 when there is an update)
#   cmd-agent-update --force      install again even when nothing changed
#   cmd-agent-update --auto on    look once a day and update by itself;  --auto off stops that
#
# It is run by this machine's administrator, by the timer of --auto, or because an admin pressed "Update" in CMD
# (Settings → Agents): the hub says so in the answer to the agent's next report, the agent leaves a note, and
# cmd-agent-update.path starts this script (agent/selfupdate.go). `cmd-agent update off` forbids that last one here.
#
# Whoever controls the hub then decides what runs as root on this server, as with any package source. A server that enrolled with a certificate asks the hub over
# TLS it can check; one without it, over plain http, trusts anybody who can stand between the two.
#
# What is kept: the token, the certificate, the settings, scrape.yml, and the choices made at install time
# (no metrics, no exporters). install.sh --update is what reads them back.
set -euo pipefail

CONF="/etc/default/cmd-agent"
STATE="/var/lib/cmd-agent"

mode="update"; auto=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) mode="check"; shift ;;
    --force) mode="force"; shift ;;
    --auto) auto="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }
# taken away first: left in place it would start this again and again
rm -f "$STATE/update-asked"

hub="$(sed -n 's/^CMD_HUB_URL=//p' "$CONF" 2>/dev/null | tail -1)"
[ -n "$hub" ] || hub="$(head -1 "$STATE/hub" 2>/dev/null || true)"
hub="${hub%/}"
[ -n "$hub" ] || { echo "no hub address in $CONF — this server is not enrolled" >&2; exit 1; }

case "$auto" in
  "") ;;
  on)
    systemctl enable --now cmd-agent-update.timer
    echo "this server now looks for a new agent at its hub once a day"
    [ -s "$STATE/hub-mtls-url" ] || case "$hub" in http://*) echo "note: the hub is reached over plain http — anybody on the path between them could hand this server a different agent" ;; esac
    exit 0 ;;
  off) systemctl disable --now cmd-agent-update.timer; echo "automatic updates are off"; exit 0 ;;
  *) echo "--auto takes on or off" >&2; exit 1 ;;
esac

platform="linux-$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"
have="$(head -1 "$STATE/revision" 2>/dev/null || true)"
# Where to ask. First the address the agent itself reports to: it goes through the tunnel when there is one,
# so a server in another network reaches it, and its certificate is checked against the hub's own CA. The
# ordinary address is for a server that enrolled without a certificate, or a hub that — asked over that same
# checked connection — answers that it does not serve the files there yet. Any other failure ends here:
# falling back to plain http would let whoever can block one port choose what gets installed.
want=""; from=""; ca=""
if [ -s "$STATE/hub-mtls-url" ] && [ -s "$STATE/hub-ca.crt" ]; then
  own="$(head -1 "$STATE/hub-mtls-url")"; own="${own%/}"
  if want="$(curl -fsSL -m 30 --cacert "$STATE/hub-ca.crt" "$own/install/$platform.revision" 2>/dev/null)"; then
    from="$own"; ca="$STATE/hub-ca.crt"
  else
    why=$?
    # 22 — the hub was reached, proved who it is, and answered with an HTTP error
    [ "$why" -eq 22 ] || { echo "$own did not answer as this server's hub (curl: $why) — nothing was changed" >&2; exit 1; }
  fi
fi
if [ -z "$from" ]; then
  want="$(curl -fsSL -m 30 "$hub/install/$platform.revision")" \
    || { echo "$hub did not say which agent it has (unreachable, or a CMD older than 1.7.2)" >&2; exit 1; }
  from="$hub"
fi

if [ "$have" = "$want" ] && [ "$mode" != "force" ]; then
  echo "up to date ($want)"
  exit 0
fi
if [ "$mode" = "check" ]; then
  echo "an update is waiting: ${have:-an agent from before updates} → $want"
  exit 10
fi

# one at a time: the timer and a person may meet here
exec 9>"$STATE/update.lock"
flock -n 9 || { echo "another update is already running" >&2; exit 1; }

# Downloaded whole and only then run: a connection that breaks halfway must not leave half a script running.
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
curl -fsSL -m 60 ${ca:+--cacert "$ca"} -o "$tmp" "$from/install"
echo "updating: ${have:-an agent from before updates} → $want (from $from)"
CMD_AGENT_HUB="$from" sh "$tmp" --update </dev/null 9>&-
