#!/usr/bin/env bash
# Take CMD off a server completely — the agent and everything installed alongside it.
#
#   ./cleanup.sh                  everything CMD put on this server, and nothing else
#   ./cleanup.sh --node-exporter  the exporter too, even when it was here before CMD
#   ./cleanup.sh --dry-run        only say what it would remove
#   ./cleanup.sh --yes            do not ask (for automation)
#
# What it removes is what CMD added: its own units, binaries, settings, token, certificate and spool,
# and the metrics exporter only if CMD installed it — the agent's installer writes that down when it
# does. On a client's server the exporter is usually theirs, feeding monitoring that has nothing to do
# with CMD, and the same holds for the distribution's packages: taking those would be a second outage,
# caused by the cleanup of the first.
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
# No cd into its own folder, deliberately: every path here is absolute and system-wide, and changing
# directory first broke --help, which reads this file through the relative path it was started with.

DRY=""; ASSUME_YES="${CMD_CLEANUP_YES:-}"; WITH_NODE_EXPORTER=""
for arg in "$@"; do
  case "$arg" in
    --dry-run)        DRY=1 ;;
    --yes|-y)         ASSUME_YES=1 ;;
    --node-exporter)  WITH_NODE_EXPORTER=1 ;;
    -h|--help)        sed -n '2,21p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'error: unknown option %s — see --help\n' "$arg" >&2; exit 1 ;;
  esac
done

# whoever started this may be standing in /opt/cmd-agent, which is about to go
BESIDE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd /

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
AGENT_UNITS="cmd-agent-update.path cmd-agent-update.timer cmd-agent-update.service cmd-agent-sources.service cmd-agent.timer cmd-agent.service cmd-agent-disks.timer cmd-agent-disks.service cmd-agent-power.timer cmd-agent-power.service cmd-vmagent.service"
EXPORTER_UNITS="hw-textfile.timer hw-textfile.service sw-textfile.timer sw-textfile.service flow-exporter.service
                cmd-ipmi-exporter.service cmd-smartctl-exporter.service"
AGENT_FILES="/usr/local/bin/cmd-agent /usr/local/bin/cmd-agent-update /usr/local/bin/cmd-agent-setup-terminal
             /usr/local/bin/cmd-agent-setup-proxmox /usr/local/bin/vmagent /etc/default/cmd-agent /etc/default/cmd-vmagent
             /etc/cmd-vmagent /var/lib/cmd-agent /var/lib/cmd-vmagent /opt/cmd-agent"
EXPORTER_FILES="/usr/local/bin/hw-textfile.py /usr/local/bin/sw-textfile.py /usr/local/bin/flow-exporter.py
                /etc/default/hw-textfile /etc/default/sw-textfile /etc/default/flow-exporter
                /usr/local/bin/cmd-ipmi-exporter /usr/local/bin/cmd-smartctl-exporter /etc/cmd-ipmi-exporter.yml"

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
# The web terminal's key: a server that leaves CMD must not keep a door open for it. One marked line per file.
KEY_FILES=""
for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do
  $SUDO grep -qs ' cmd-terminal$' "$f" && KEY_FILES="$KEY_FILES $f"
done
[[ -n "$KEY_FILES" ]] && { note "the CMD terminal's key in:$KEY_FILES"; FOUND=1; }
# The token, role and firewall rule cmd-agent-setup-proxmox made on a Proxmox host
PVE_FOUND=""
if $SUDO test -s /var/lib/cmd-agent/pve-platform.json || $SUDO test -e /var/lib/cmd-agent/pve-platform.sent; then
  PVE_FOUND=1; FOUND=1; note "what cmd-agent-setup-proxmox made on this Proxmox: its API token, role and firewall rule"
fi
# The private link the hub handed out at enrolment. The agent writes this file and brings the interface
# up (agent/vpn.go, where the name is a constant), so taking the agent off and leaving the tunnel means
# a server that still dials a hub it no longer reports to — and comes up that way at every boot.
VPN_CONF="/etc/wireguard/cmd0.conf"
VPN_FOUND=""
if [[ -e "$VPN_CONF" ]]; then
  VPN_FOUND=1; FOUND=1
  vpn_state="$VPN_CONF, interface cmd0"
  [[ "$(systemctl is-enabled wg-quick@cmd0 2>/dev/null || true)" == "enabled" ]] && vpn_state="$vpn_state, enabled at boot"
  note "the private link: $vpn_state"
fi
# Whose exporter is it. The agent's installer writes this file when it installed one itself, and writes
# nothing when it found one already answering on 9100 and left it where it was.
OWNED_MARK="/var/lib/cmd-agent/exporter-installed-by-cmd"
EXPORTER_OWNED=""
[[ -e "$OWNED_MARK" ]] && EXPORTER_OWNED="$(cat "$OWNED_MARK" 2>/dev/null || echo yes)"
# What CMD put there is what goes: beside a package of CMD's there may be the machine's own exporter in
# /usr/local/bin, and that one goes only when --node-exporter says so
TAKE_PACKAGE=1; TAKE_UPSTREAM=1
if [[ -z "$WITH_NODE_EXPORTER" ]]; then
  [[ "$EXPORTER_OWNED" == package ]] && TAKE_UPSTREAM=""
  [[ "$EXPORTER_OWNED" == upstream ]] && TAKE_PACKAGE=""
fi
FOREIGN_EXPORTER=""
[[ -z "$TAKE_UPSTREAM" && ( -e /usr/local/bin/node_exporter || -e /etc/systemd/system/node_exporter.service ) ]] && FOREIGN_EXPORTER=1
REMOVE_EXPORTER=""
[[ -n "$EXPORTER_OWNED" || -n "$WITH_NODE_EXPORTER" ]] && REMOVE_EXPORTER=1
# A packaged agent owns /usr/bin/cmd-agent: that one goes through the package manager, because deleting
# a file behind a package's back leaves the manager believing it is still there.
PKG=""
if [[ -e /usr/bin/cmd-agent ]]; then
  command -v dpkg >/dev/null && dpkg -s cmd-agent >/dev/null 2>&1 && PKG=deb
  command -v rpm  >/dev/null && rpm -q cmd-agent  >/dev/null 2>&1 && PKG=rpm
  note "the agent came from a package (${PKG:-unknown}): /usr/bin/cmd-agent"
  FOUND=1
fi
if [[ -n "$REMOVE_EXPORTER" ]]; then
  if [[ -n "$EXPORTER_OWNED" ]]; then
    note "the metrics exporter, which CMD installed here itself ($EXPORTER_OWNED)$([[ -z "$FOREIGN_EXPORTER" ]] && echo ", and /var/lib/node_exporter")"
    [[ -n "$FOREIGN_EXPORTER" ]] && note "kept: this machine's own exporter, /usr/local/bin/node_exporter, and the folder it reads"
  else
    note "the metrics exporter — CMD did not install it, and --node-exporter says to take it anyway"
  fi
  FOUND=1
fi
if [[ -z "$FOUND" ]]; then
  note "nothing — this server has no agent and nothing CMD left behind"
  exit 0
fi
[[ -z "$REMOVE_EXPORTER" ]] && note "kept: the metrics exporter and the distribution's packages — CMD installed none of them (--node-exporter takes the exporter anyway)"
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
    systemctl cat "$u" >/dev/null 2>&1 || continue
    run $SUDO systemctl stop "$u"
    # A service a timer starts has no [Install] section, and `disable` on it prints ten lines about
    # units "not meant to be enabled" — true, harmless, and indistinguishable from a fault in a log
    # somebody reads later. Disable what is actually enabled; stopping is what matters for the rest.
    [[ "$(systemctl is-enabled "$u" 2>/dev/null || true)" == "enabled" ]] && run $SUDO systemctl -q disable "$u"
  done
  for u in $AGENT_UNITS $EXPORTER_UNITS; do
    [[ -e "/etc/systemd/system/$u" ]] && run $SUDO rm -f "/etc/systemd/system/$u"
  done
  run $SUDO systemctl daemon-reload
  # A unit that was in a failed state when its file went away stays in systemd's list as
  # "not-found failed" until the failure is cleared. Nothing runs, but `systemctl list-units 'cmd-*'`
  # still answers with CMD's name on a server that was supposed to have none of it left.
  # Only the ones systemd still knows: given a name it has never heard of, reset-failed refuses the
  # whole call, so a fixed list of ten names fails on every machine that was not running all ten.
  stale="$(systemctl list-units --all --plain --no-legend $AGENT_UNITS $EXPORTER_UNITS 2>/dev/null | awk '{print $1}' | tr '\n' ' ')"
  [[ -n "${stale// /}" ]] && run $SUDO systemctl reset-failed $stale
else
  note "no systemd here — stop whatever runs the agent on this machine by hand"
fi

if [[ -n "$VPN_FOUND" ]]; then
  say "Removing the private link"
  [[ -n "$HAS_SYSTEMD" ]] && run $SUDO systemctl -q disable --now wg-quick@cmd0
  run $SUDO rm -f "$VPN_CONF"
  ip link show cmd0 >/dev/null 2>&1 && run $SUDO ip link delete cmd0
fi

if [[ -n "$PVE_FOUND" ]]; then
  for f in /usr/local/bin/cmd-agent-setup-proxmox /usr/bin/cmd-agent-setup-proxmox "$BESIDE/setup-proxmox.sh"; do
    [[ -f "$f" ]] && { run $SUDO bash "$f" --remove; break; }
  done
fi

for f in $KEY_FILES; do
  # written back into the same file, so its owner and mode stay what they were
  run $SUDO sh -c 'kept="$(grep -v " cmd-terminal\$" "$1" || true)"; printf "%s\n" "$kept" | sed "/^\$/d" > "$1.cmd-tmp"; cat "$1.cmd-tmp" > "$1"; rm -f "$1.cmd-tmp"' sh "$f"
done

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
getent group cmd-agent >/dev/null && run $SUDO groupdel cmd-agent

# ── The exporter, only when asked ──────────────────────────────────────────────────────────────────
if [[ -n "$REMOVE_EXPORTER" ]]; then
  say "Removing the metrics exporter"
  if [[ -n "$HAS_SYSTEMD" ]]; then
    for u in ${TAKE_PACKAGE:+prometheus-node-exporter} ${TAKE_UPSTREAM:+node_exporter}; do
      systemctl cat "$u" >/dev/null 2>&1 || continue
      run $SUDO systemctl stop "$u"
      [[ "$(systemctl is-enabled "$u" 2>/dev/null || true)" == "enabled" ]] && run $SUDO systemctl -q disable "$u"
    done
  fi
  if [[ -z "$TAKE_PACKAGE" ]]; then :
  elif command -v dpkg >/dev/null && dpkg -s prometheus-node-exporter >/dev/null 2>&1; then
    # its companion package of extra collectors comes as a recommendation and is of no use without it
    extra=""; dpkg -s prometheus-node-exporter-collectors >/dev/null 2>&1 && extra="prometheus-node-exporter-collectors"
    # another apt (an update check on a desktop) is waited for; what apt says is shown only when it refuses
    purge() {
      local out
      out="$($SUDO env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=120 purge -y -qq "$@" 2>&1)" && return 0
      printf '%s\n' "$out" | tail -4 | sed 's/^/    /'
      return 1
    }
    run purge prometheus-node-exporter $extra
  elif command -v rpm >/dev/null && rpm -q node_exporter >/dev/null 2>&1; then
    command -v dnf >/dev/null && run $SUDO dnf remove -y node_exporter || run $SUDO rpm -e node_exporter
  fi
  # the upstream install (agent/install-node-exporter.sh) when there was no package for it
  [[ -n "$TAKE_UPSTREAM" ]] && for f in /usr/local/bin/node_exporter /etc/systemd/system/node_exporter.service /etc/default/node_exporter; do
    [[ -e "$f" ]] && run $SUDO rm -f "$f"
  done
  [[ -n "$TAKE_UPSTREAM" ]] && getent passwd node_exporter >/dev/null && run $SUDO userdel node_exporter
  # The textfiles are what CMD's collectors wrote — they go with the collectors, not before them. The
  # folder itself goes only on this path: an exporter that is not CMD's may be configured to read it,
  # and a textfile folder that is suddenly missing makes that exporter fault on every scrape.
  [[ -z "$FOREIGN_EXPORTER" && -e /var/lib/node_exporter ]] && run $SUDO rm -rf /var/lib/node_exporter
  [[ -e "$OWNED_MARK" ]] && run $SUDO rm -f "$OWNED_MARK"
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
note "to connect it again: get a new command in Settings → Agents and run it here"
