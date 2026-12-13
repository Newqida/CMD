#!/usr/bin/env bash
# Take CMD off a server completely — the agent and everything installed alongside it.
#
#   ./cleanup.sh                  the agent: units, binaries, settings, token, certificate, spool
#   ./cleanup.sh --node-exporter  and the exporter the agent installed for metrics
#   ./cleanup.sh --dry-run        only say what it would remove
#   ./cleanup.sh --yes            do not ask (for automation)
#
# `install.sh --uninstall` does the same for an installation that still has its kept copy in
# /opt/cmd-agent. This script needs nothing but itself: copy it to a server, or run it from a checkout,
# and it finds what is there. That matters on a machine that was used for a test months ago, where the
# folder was deleted by hand and the units kept running — the state nobody can undo with the installer
# that is no longer on disk.
#
# It leaves the server's entry in CMD alone, because an agent cannot revoke itself: close it in
# Settings → Agents. Removing the agent only stops it reporting.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

DRY=""; ASSUME_YES="${CMD_CLEANUP_YES:-}"; WITH_NODE_EXPORTER=""
for arg in "$@"; do
  case "$arg" in
    --dry-run)        DRY=1 ;;
    --yes|-y)         ASSUME_YES=1 ;;
    --node-exporter)  WITH_NODE_EXPORTER=1 ;;
    -h|--help)        sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'error: unknown option %s — see --help\n' "$arg" >&2; exit 1 ;;
  esac
done

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
FAILED=()
# One path for both modes, so --dry-run cannot drift from what really happens. A failing step is
# reported at the end rather than stopping the teardown: half-removed is the state this script is for.
run() {
  if [[ -n "$DRY" ]]; then printf '  would run: %s\n' "$*"; return 0; fi
  "$@" || { note "failed (going on): $*"; FAILED+=("$*"); return 0; }
}

SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  command -v sudo >/dev/null || die "this removes system services, so it needs root — run it as root"
  SUDO="sudo"
fi
HAS_SYSTEMD=""; command -v systemctl >/dev/null && HAS_SYSTEMD=1

# The agent's own units, and the ones CMD's extra collectors install beside it (deploy/install-exporter.sh).
AGENT_UNITS="cmd-agent.timer cmd-agent.service cmd-agent-power.timer cmd-agent-power.service cmd-vmagent.service"
EXPORTER_UNITS="hw-textfile.timer hw-textfile.service sw-textfile.timer sw-textfile.service flow-exporter.service"
AGENT_FILES="/usr/local/bin/cmd-agent /usr/local/bin/vmagent /etc/default/cmd-agent /etc/default/cmd-vmagent
             /etc/cmd-vmagent /var/lib/cmd-agent /var/lib/cmd-vmagent /opt/cmd-agent"
EXPORTER_FILES="/usr/local/bin/hw-textfile.py /usr/local/bin/sw-textfile.py /usr/local/bin/flow-exporter.py
                /etc/default/hw-textfile /etc/default/sw-textfile /etc/default/flow-exporter"

# ── What is on this server ─────────────────────────────────────────────────────────────────────────
say "This would be removed"
FOUND=""
FOUND_UNITS=""
for u in $AGENT_UNITS $EXPORTER_UNITS; do
  [[ -e "/etc/systemd/system/$u" ]] && { FOUND_UNITS="$FOUND_UNITS $u"; FOUND=1; }
done
[[ -n "${FOUND_UNITS// /}" ]] && note "services:$FOUND_UNITS"
FOUND_FILES=""
for f in $AGENT_FILES $EXPORTER_FILES; do
  [[ -e "$f" ]] && { FOUND_FILES="$FOUND_FILES $f"; FOUND=1; }
done
[[ -n "${FOUND_FILES// /}" ]] && note "files:$FOUND_FILES"
getent passwd cmd-vmagent >/dev/null && { note "the account vmagent runs as: cmd-vmagent"; FOUND=1; }
# A packaged agent owns /usr/bin/cmd-agent: that one goes through the package manager, because deleting
# a file behind a package's back leaves the manager believing it is still there.
PKG=""
if [[ -e /usr/bin/cmd-agent ]]; then
  command -v dpkg >/dev/null && dpkg -s cmd-agent >/dev/null 2>&1 && PKG=deb
  command -v rpm  >/dev/null && rpm -q cmd-agent  >/dev/null 2>&1 && PKG=rpm
  note "the agent came from a package (${PKG:-unknown}): /usr/bin/cmd-agent"
  FOUND=1
fi
if [[ -n "$WITH_NODE_EXPORTER" ]]; then
  note "the metrics exporter: prometheus-node-exporter or /usr/local/bin/node_exporter, and /var/lib/node_exporter"
  FOUND=1
fi
if [[ -z "$FOUND" ]]; then
  note "nothing — this server has no agent and nothing CMD left behind"
  exit 0
fi
[[ -z "$WITH_NODE_EXPORTER" ]] && note "kept: the metrics exporter on :9100 — it may have been here before CMD (--node-exporter removes it)"
note "kept: this server's entry in CMD — revoke it in Settings → Agents, an agent cannot revoke itself"

if [[ -z "$DRY" && -z "$ASSUME_YES" ]]; then
  [[ -t 0 ]] || die "nobody is there to answer. Run it in a terminal, or pass --yes"
  read -r -p $'\n  Remove all of it? [y/N] ' answer || answer=""
  [[ "$answer" =~ ^[YyДд] ]] || die "nothing was removed"
fi

# ── The agent ──────────────────────────────────────────────────────────────────────────────────────
say "Removing the agent"
if [[ -n "$HAS_SYSTEMD" ]]; then
  for u in $AGENT_UNITS $EXPORTER_UNITS; do
    systemctl cat "$u" >/dev/null 2>&1 && run $SUDO systemctl disable --now "$u"
  done
  for u in $AGENT_UNITS $EXPORTER_UNITS; do
    [[ -e "/etc/systemd/system/$u" ]] && run $SUDO rm -f "/etc/systemd/system/$u"
  done
  run $SUDO systemctl daemon-reload
else
  note "no systemd here — stop whatever runs the agent on this machine by hand"
fi

for f in $AGENT_FILES $EXPORTER_FILES; do
  [[ -e "$f" ]] && run $SUDO rm -rf "$f"
done

case "$PKG" in
  deb) run $SUDO apt-get purge -y cmd-agent ;;
  rpm) if command -v dnf >/dev/null; then run $SUDO dnf remove -y cmd-agent; else run $SUDO rpm -e cmd-agent; fi ;;
  "")  ;;
  *)   note "/usr/bin/cmd-agent is there but no package owns it — remove it by hand" ;;
esac

# The account outlives the files, and the next install would find it and reuse it. Harmless, but a
# cleanup that leaves accounts behind is not one you can trust to have left nothing.
getent passwd cmd-vmagent >/dev/null && run $SUDO userdel cmd-vmagent

# ── The exporter, only when asked ──────────────────────────────────────────────────────────────────
if [[ -n "$WITH_NODE_EXPORTER" ]]; then
  say "Removing the metrics exporter"
  if [[ -n "$HAS_SYSTEMD" ]]; then
    for u in prometheus-node-exporter node_exporter; do
      systemctl cat "$u" >/dev/null 2>&1 && run $SUDO systemctl disable --now "$u"
    done
  fi
  if command -v dpkg >/dev/null && dpkg -s prometheus-node-exporter >/dev/null 2>&1; then
    run $SUDO apt-get purge -y prometheus-node-exporter
  elif command -v rpm >/dev/null && rpm -q node_exporter >/dev/null 2>&1; then
    command -v dnf >/dev/null && run $SUDO dnf remove -y node_exporter || run $SUDO rpm -e node_exporter
  fi
  # the upstream install (agent/install-node-exporter.sh) when there was no package for it
  for f in /usr/local/bin/node_exporter /etc/systemd/system/node_exporter.service /etc/default/node_exporter; do
    [[ -e "$f" ]] && run $SUDO rm -f "$f"
  done
  getent passwd node_exporter >/dev/null && run $SUDO userdel node_exporter
  # The textfiles are what CMD's collectors wrote — they go with the collectors, not before them.
  [[ -e /var/lib/node_exporter ]] && run $SUDO rm -rf /var/lib/node_exporter
  [[ -n "$HAS_SYSTEMD" ]] && run $SUDO systemctl daemon-reload
fi

# ── Where this leaves the server ───────────────────────────────────────────────────────────────────
if [[ -n "$DRY" ]]; then
  say "Nothing was touched (--dry-run)"
  exit 0
fi
if [[ ${#FAILED[@]} -gt 0 ]]; then
  say "Done, with ${#FAILED[@]} step(s) that did not go through"
  for f in "${FAILED[@]}"; do note "$f"; done
else
  say "Done — this server has nothing of CMD on it"
fi
note "the server still exists in CMD: revoke it in Settings → Agents"
note "enrol it again: a fresh invitation, then agent/install.sh --hub … --token …"
