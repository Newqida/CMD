#!/usr/bin/env bash
# Installs the CMD agent on this Mac and enrols it. Run as root:
#
#   ./install-macos.sh --hub https://cmd.example.com --token cmd-enrol-…
#   ./install-macos.sh --hub … --token … --device mac-studio   # bind it to a registry device straight away
#   ./install-macos.sh --hub … --token … --metrics push        # vmagent pushes this Mac's metrics to the hub
#   ./install-macos.sh --hub … --token … --metrics none        # inventory only
#   ./install-macos.sh --hub … --token … --power               # may also switch iron off (hub must agree)
#   ./install-macos.sh --uninstall                             # remove the agent and everything it wrote
#
# The same installer as install.sh, with launchd in place of systemd. Everything that decides what CMD
# knows — enrolment, the token, mutual TLS, what a snapshot holds — is in the binary and is the same on
# every platform; what differs is where files live and who starts things, and that is all this script is.
#
# Where things go on a Mac:
#   /usr/local/bin/cmd-agent                      the binary
#   /usr/local/etc/cmd-agent.conf                 settings (never overwritten without --force)
#   /usr/local/var/lib/cmd-agent/                 token, certificate, spool — mode 700
#   /Library/LaunchDaemons/com.command-center.*   the launchd jobs
#   /opt/cmd-agent/                               a copy of this folder, to re-install or remove later
set -euo pipefail
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "${BASH_SOURCE[0]}")"

hub=""; token=""; device=""; insecure=""; force=""; uninstall=""; metrics="push"; queue="1GB"; power=""
while [ $# -gt 0 ]; do
  case "$1" in
    --hub) hub="$2"; shift 2 ;;
    --token) token="$2"; shift 2 ;;
    --device) device="$2"; shift 2 ;;
    --insecure) insecure="1"; shift ;;
    --force) force="1"; shift ;;
    --power) power="1"; shift ;;
    --uninstall) uninstall="1"; shift ;;
    --no-metrics) metrics="none"; shift ;;
    --metrics) metrics="$2"; shift 2 ;;
    --metrics-queue) queue="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$SELF"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

[ "$(uname -s)" = "Darwin" ] || { echo "this is the macOS installer; on Linux run ./install.sh" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "root is required (sudo ./install-macos.sh …)" >&2; exit 1; }

# Written with ${X:?} wherever a path is removed or installed over: an unset variable then stops the
# script instead of naming the root of the disk.
DATA=/usr/local/var/lib/cmd-agent
CONF=/usr/local/etc/cmd-agent.conf
LOGS=/usr/local/var/log
DAEMONS=/Library/LaunchDaemons
KEEP=/opt/cmd-agent
LABEL=com.command-center.agent
# BSD sed needs the empty suffix spelled out, or it reads the next argument as the backup extension and
# edits nothing. One function, so the difference lives in one place and not in six call sites.
edit() { sed -i '' "$1" "$2"; }

# launchctl has two generations of commands and macOS still answers to both. bootstrap/bootout is the one
# Apple documents now; load/unload is what older systems have. Whichever answers is used.
load_daemon() {
  local plist="$1" label="$2"
  launchctl bootout "system/$label" >/dev/null 2>&1 || true
  launchctl bootstrap system "$plist" 2>/dev/null || launchctl load -w "$plist"
}
unload_daemon() {
  local label="$1"
  launchctl bootout "system/$label" >/dev/null 2>&1 \
    || launchctl unload -w "${DAEMONS:?}/$label.plist" >/dev/null 2>&1 || true
}

# ---------------------------------------------------------------------------------------------------
# Removal. Everything this installer ever wrote, in one command: a Mac that is being handed on or moved
# to another hub should not keep a token that still works. CMD keeps the machine until somebody revokes
# it there — deleting files here cannot un-tell the hub.
# ---------------------------------------------------------------------------------------------------
if [ -n "$uninstall" ]; then
  for label in "${LABEL:?}" "${LABEL:?}-power" "${LABEL:?}-vmagent"; do unload_daemon "$label"; done
  rm -f "${DAEMONS:?}/${LABEL:?}.plist" "${DAEMONS:?}/${LABEL:?}-power.plist" "${DAEMONS:?}/${LABEL:?}-vmagent.plist"
  rm -f /usr/local/bin/cmd-agent /usr/local/bin/vmagent
  rm -f "${CONF:?}" /usr/local/etc/cmd-vmagent.conf
  rm -rf /usr/local/etc/cmd-agent /usr/local/etc/cmd-vmagent "${DATA:?}" /usr/local/var/lib/cmd-vmagent "${KEEP:?}"
  rm -f "${LOGS:?}/cmd-agent.log" "${LOGS:?}/cmd-agent-power.log" "${LOGS:?}/cmd-agent-vmagent.log"
  echo "removed: binary, launchd jobs, settings, token, certificate, spool and $KEEP"
  echo "this Mac still exists in CMD — revoke it there (Settings → Agents) to close its access"
  exit 0
fi

[ -n "$hub" ] || { echo "--hub is required" >&2; exit 1; }
while [ "${hub%/}" != "$hub" ]; do hub="${hub%/}"; done
case "$metrics" in
  push|scrape|none) ;;
  *) echo "--metrics takes push, scrape or none (got '$metrics')" >&2; exit 1 ;;
esac

# Apple Silicon says arm64 and Intel says x86_64; Go calls the second one amd64.
arch="$(uname -m | sed 's/x86_64/amd64/')"
binary="$(ls -1 dist/cmd-agent-*-darwin-"$arch" 2>/dev/null | tail -1 || true)"
[ -n "$binary" ] || { echo "no binary for darwin-$arch in dist/ — on the CMD host run ./build.sh $arch darwin" >&2; exit 1; }

install -m 755 "$binary" /usr/local/bin/cmd-agent
install -d -m 700 "${DATA:?}"
install -d -m 755 "${LOGS:?}"
echo "installed /usr/local/bin/cmd-agent ($(/usr/local/bin/cmd-agent version))"

# A copy of what this install was made from, in one known place: the folder someone copied over lands
# wherever they happened to be, and then there is nothing to re-run and a second install is done blind.
if [ "$PWD" != "$KEEP" ]; then
  install -d -m 755 "${KEEP:?}" "${KEEP:?}/dist"
  install -m 755 "$SELF" "${KEEP:?}/install-macos.sh"
  for f in "${LABEL:?}.plist" "${LABEL:?}-power.plist" vmagent-scrape.yml README.md; do
    [ -e "$f" ] && install -m 644 "$f" "${KEEP:?}/$f"
  done
  install -m 755 "$binary" "${KEEP:?}/dist/$(basename "$binary")"
  for v in dist/vmagent-*-darwin-"$arch"; do
    [ -e "$v" ] && install -m 755 "$v" "${KEEP:?}/dist/$(basename "$v")"
  done
  echo "kept a copy in $KEEP (re-install or ./install-macos.sh --uninstall from there)"
fi

# What this Mac was told before. A hub that has changed is the whole reason re-installing used to need
# --force: the file stayed, the agent kept reporting to the old address, and nothing said so.
old_hub=""
[ -e "$CONF" ] && old_hub="$(sed -n 's/^CMD_HUB_URL=//p' "$CONF" | head -1)"
hub_changed=""
[ -n "$old_hub" ] && [ "$old_hub" != "$hub" ] && hub_changed="1"

if [ -e "$CONF" ] && [ -n "$hub_changed" ] && [ -z "$force" ]; then
  edit "s|^CMD_HUB_URL=.*|CMD_HUB_URL=${hub}|" "$CONF"
  echo "hub changed: $old_hub → $hub (rewrote CMD_HUB_URL in $CONF, left the rest alone)"
fi

if [ ! -e "$CONF" ] || [ -n "$force" ]; then
  install -d -m 755 /usr/local/etc
  umask 077
  cat > "$CONF" <<CONF
# CMD agent on macOS. The hub address and how often a snapshot is sent.
CMD_HUB_URL=${hub}
CMD_AGENT_DEVICE=${device}
CMD_AGENT_INTERVAL=3600
CMD_AGENT_SPOOL=${DATA}/spool
CMD_AGENT_TOKEN_FILE=${DATA}/token
# 1 — accept a hub certificate that cannot be verified (a self-signed one on an internal address)
CMD_AGENT_INSECURE=${insecure:-0}
CONF
  umask 022
  echo "wrote $CONF"
elif [ -z "$hub_changed" ]; then
  echo "$CONF already exists — left alone (--force overwrites it)"
fi

# ---------------------------------------------------------------------------------------------------
# Enrolment. A token already on disk is not by itself a reason to do nothing: it may belong to another
# hub, or to a machine that was revoked there, and then the agent talks to a hub that answers 401 for
# ever while the installer reports success. So the token is tried, and only one that works is kept.
# ---------------------------------------------------------------------------------------------------
enrol_now() {
  [ -n "$token" ] || {
    echo "this Mac needs enrolling again, but no --token was given" >&2
    echo "  get an invitation in CMD (Settings → Agents) and run: cmd-agent enrol --hub $hub --token cmd-enrol-…" >&2
    return 1
  }
  rm -f "${DATA:?}/client.crt" "${DATA:?}/client.key"   # the old identity is for the old hub
  /usr/local/bin/cmd-agent enrol --token "$token"
}

if [ ! -s "$DATA/token" ]; then
  if [ -n "$token" ]; then
    enrol_now
  else
    echo "no --token given, so this Mac is not enrolled yet; enrol it with:" >&2
    echo "  cmd-agent enrol --hub $hub --token cmd-enrol-…" >&2
  fi
elif [ -n "$force" ] || [ -n "$hub_changed" ]; then
  echo "enrolling again: ${hub_changed:+the hub is a different one}${force:+--force was given}"
  enrol_now
elif /usr/local/bin/cmd-agent once >/dev/null 2>&1; then
  echo "this Mac is already enrolled and the hub knows it — token left alone"
elif [ -n "$token" ]; then
  echo "the hub does not accept this machine's token any more — enrolling again"
  enrol_now
else
  echo "this Mac has a token, but the hub does not accept it (revoked, or it belongs to another hub)" >&2
  echo "  re-run with --token cmd-enrol-… to enrol it again, or ./install-macos.sh --uninstall to clear it" >&2
fi

[ -s "$DATA/token" ] && /usr/local/bin/cmd-agent once && echo "first snapshot sent"

# ---------------------------------------------------------------------------------------------------
# The hourly job. launchd wants the file owned by root and not writable by anyone else, or it refuses to
# load it — so the ownership is set rather than hoped for.
# ---------------------------------------------------------------------------------------------------
install -m 644 -o root -g wheel "${LABEL:?}.plist" "${DAEMONS:?}/${LABEL:?}.plist"
load_daemon "${DAEMONS:?}/${LABEL:?}.plist" "${LABEL:?}"
if launchctl print "system/$LABEL" >/dev/null 2>&1; then
  echo "launchd job loaded: $LABEL (hourly)"
else
  echo "launchd did not load $LABEL — see $LOGS/cmd-agent.log" >&2
fi

# ---------------------------------------------------------------------------------------------------
# Power, if this machine's own administrator asked for it. The setting goes into the config (without it
# the agent refuses the task and says so) and the second job is loaded. The hub must also have granted
# this agent power, so neither half is enough on its own — which is the point.
# ---------------------------------------------------------------------------------------------------
if [ -n "$power" ]; then
  if grep -q "^CMD_AGENT_POWER=" "$CONF" 2>/dev/null; then
    edit 's|^CMD_AGENT_POWER=.*|CMD_AGENT_POWER=on|' "$CONF"
  else
    printf '\n# This Mac allows CMD to switch the iron it collects off and on (agent/power.go).\n# The hub must also have granted this agent power; remove this line to take the permission back.\nCMD_AGENT_POWER=on\n' >> "$CONF"
  fi
  install -m 644 -o root -g wheel "${LABEL:?}-power.plist" "${DAEMONS:?}/${LABEL:?}-power.plist"
  load_daemon "${DAEMONS:?}/${LABEL:?}-power.plist" "${LABEL:?}-power"
  echo "power allowed on this Mac: CMD_AGENT_POWER=on in $CONF, job $LABEL-power loaded (every 30s)"
fi

# ---------------------------------------------------------------------------------------------------
# Metrics: vmagent next to the agent, as on Linux — it already does the on-disk queue, the retries and
# the relabelling, and CMD's own VictoriaMetrics is the receiver. The agent's token authorises the push,
# so revoking this Mac in CMD stops its metrics too.
#
# One honest difference from Linux: there, vmagent runs as its own unprivileged user and reads the token
# through a group. macOS has no system account to borrow, and creating one with dscl for this would be a
# second thing to maintain, so here it runs as root and reads the same single token file. What it does is
# still localhost scraping and one outbound connection.
# ---------------------------------------------------------------------------------------------------
vmbin="$(ls -1 dist/vmagent-*-darwin-"$arch" 2>/dev/null | tail -1 || true)"
if [ "$metrics" = "none" ]; then
  echo "metrics: skipped — this Mac reports its inventory only"
elif [ "$metrics" = "scrape" ]; then
  echo "metrics: nothing installed here — this site's own Prometheus scrapes this Mac"
  echo "  point it at: 127.0.0.1:9100 (node_exporter: brew install node_exporter)"
  echo "  CMD shows no graphs for this Mac until that Prometheus remote-writes into the hub"
elif [ -z "$vmbin" ]; then
  echo "metrics: no vmagent for darwin-$arch in dist/ — on the CMD host run ./fetch-vmagent.sh $arch darwin, then copy this folder over again"
elif [ ! -s "$DATA/token" ]; then
  echo "metrics: skipped — this Mac is not enrolled yet, so there is no token to send" >&2
else
  install -m 755 "$vmbin" /usr/local/bin/vmagent
  install -d -m 755 /usr/local/etc/cmd-vmagent /usr/local/var/lib/cmd-vmagent
  if [ ! -e /usr/local/etc/cmd-vmagent/scrape.yml ] || [ -n "$force" ]; then
    install -m 644 vmagent-scrape.yml /usr/local/etc/cmd-vmagent/scrape.yml
  elif grep -qx '  scrape_interval: 30s' /usr/local/etc/cmd-vmagent/scrape.yml && grep -qx '  scrape_timeout: 10s' /usr/local/etc/cmd-vmagent/scrape.yml; then
    # every 5 seconds since agent 0.5.0 — only the two lines this script itself used to write
    sed -i '' 's/^  scrape_interval: 30s$/  scrape_interval: 5s/; s/^  scrape_timeout: 10s$/  scrape_timeout: 5s/' /usr/local/etc/cmd-vmagent/scrape.yml
  fi
  # Where the metrics go, and with what. The mutual-TLS flags are added only when the hub handed this
  # machine a certificate: a hub reached over plain HTTPS takes the bearer token alone.
  extra=""
  if [ -s "$DATA/client.crt" ] && [ -s "$DATA/client.key" ]; then
    extra="-remoteWrite.tlsCertFile=$DATA/client.crt -remoteWrite.tlsKeyFile=$DATA/client.key"
    [ -s "$DATA/hub-ca.crt" ] && extra="$extra -remoteWrite.tlsCAFile=$DATA/hub-ca.crt"
  fi
  url="$hub/api/metrics/write"
  [ -s "$DATA/hub-mtls-url" ] && url="$(cat "$DATA/hub-mtls-url")/api/metrics/write"
  # This plist is written here rather than kept in the repository: every path in it comes from this
  # install — the hub address, the queue size, the certificate flags — so a template would be a file that
  # is never used as it stands.
  {
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>'
    printf '%s\n' '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    printf '%s\n' '<plist version="1.0"><dict>'
    printf '    <key>Label</key><string>%s-vmagent</string>\n' "$LABEL"
    printf '%s\n' '    <key>ProgramArguments</key><array>'
    printf '        <string>/usr/local/bin/vmagent</string>\n'
    printf '        <string>-promscrape.config=/usr/local/etc/cmd-vmagent/scrape.yml</string>\n'
    printf '        <string>-remoteWrite.url=%s</string>\n' "$url"
    printf '        <string>-remoteWrite.bearerTokenFile=%s/token</string>\n' "$DATA"
    printf '        <string>-remoteWrite.tmpDataPath=/usr/local/var/lib/cmd-vmagent/queue</string>\n'
    printf '        <string>-remoteWrite.maxDiskUsagePerURL=%s</string>\n' "$queue"
    printf '        <string>-httpListenAddr=127.0.0.1:8429</string>\n'
    printf '        <string>-loggerTimezone=UTC</string>\n'
    for flag in $extra; do printf '        <string>%s</string>\n' "$flag"; done
    printf '%s\n' '    </array>'
    printf '%s\n' '    <key>RunAtLoad</key><true/>'
    printf '%s\n' '    <key>KeepAlive</key><true/>'
    printf '    <key>StandardOutPath</key><string>%s/cmd-agent-vmagent.log</string>\n' "$LOGS"
    printf '    <key>StandardErrorPath</key><string>%s/cmd-agent-vmagent.log</string>\n' "$LOGS"
    printf '%s\n' '    <key>ProcessType</key><string>Background</string>'
    printf '%s\n' '</dict></plist>'
  } > "${DAEMONS:?}/${LABEL:?}-vmagent.plist"
  chown root:wheel "${DAEMONS:?}/${LABEL:?}-vmagent.plist"
  chmod 644 "${DAEMONS:?}/${LABEL:?}-vmagent.plist"
  load_daemon "${DAEMONS:?}/${LABEL:?}-vmagent.plist" "${LABEL:?}-vmagent"
  echo "metrics: vmagent pushing to $url (scrape list: /usr/local/etc/cmd-vmagent/scrape.yml)"
  echo "  it scrapes 127.0.0.1:9100 — install node_exporter for the usual metrics: brew install node_exporter"
fi

echo
echo "done. This Mac reports to $hub every hour; 'sudo cmd-agent once' sends a snapshot now."
echo "logs: $LOGS/cmd-agent.log    settings: $CONF    remove: sudo $KEEP/install-macos.sh --uninstall"
