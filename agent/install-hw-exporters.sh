#!/usr/bin/env bash
# Installs what a physical server's sensors are read through: ipmi_exporter (fans, inlet/ambient and CPU
# temperatures, power draw, the power supplies) and smartctl_exporter (every disk's temperature, power-on
# hours, wear, reallocated and pending sectors, CRC errors). Run as root:
#
#   ./install-hw-exporters.sh               # whatever this machine has: IPMI only where there is a BMC
#   ./install-hw-exporters.sh --uninstall   # only what this script put there
#
# Why: node_exporter knows the operating system, not the iron. The fans, the inlet temperature, the watts
# and the disks' health are what Infrastructure draws on a server's front and back, and without these two
# a server stands there with its ports lit and its sensors blank.
#
# Neither is CMD's code. Both are the Prometheus community's, installed from their upstream release,
# pinned and checked against its SHA-256 — the same road install-node-exporter.sh takes when the
# distribution has no package. They run under units of CMD's own name (cmd-ipmi-exporter,
# cmd-smartctl-exporter) and binaries of CMD's own name, so an exporter the machine already had is never
# touched, and cleanup.sh can take these away without asking whose they are.
#
# Both listen on the loopback only: CMD's vmagent reads them from the machine itself and pushes. This
# script adds them to /etc/cmd-vmagent/scrape.yml (once) and restarts vmagent.
#
# Both run as root, and that is not laziness: reading /dev/ipmi0 and sending SMART commands to a disk are
# things only root may do on Linux. What they get in return is as little as the unit can take away: no
# home, a read-only system, no new privileges.
set -euo pipefail

IPMI_VERSION="1.11.1"
SMART_VERSION="0.15.0"
# From each release's own digests. A download that does not match is thrown away.
sha256_of() {   # NAME ARCH
  case "$1/$2" in
    ipmi_exporter/amd64)     echo cd69fbb70f827d7462f2b552cb8c3b7596543001af12e20dc9800097dc7bddfa ;;
    ipmi_exporter/arm64)     echo e4f2c43bc94c51d0e42643e68a6b1716882bc49c116a6760dfc09fcb6dd9bf0c ;;
    smartctl_exporter/amd64) echo 32ff269f2ca5708e2aa8209c715192efcc32f87bd575cae50a76d391a484976e ;;
    smartctl_exporter/arm64) echo 9a870fe6401748f51f5edcd73057f1c90c0b975f1f48d986eacc61443320276c ;;
  esac
}

IPMI_LISTEN="127.0.0.1:9290"
SMART_LISTEN="127.0.0.1:9633"
IPMI_BIN="/usr/local/bin/cmd-ipmi-exporter"
SMART_BIN="/usr/local/bin/cmd-smartctl-exporter"
IPMI_CONF="/etc/cmd-ipmi-exporter.yml"
UNITS="/etc/systemd/system"
SCRAPE="/etc/cmd-vmagent/scrape.yml"

note() { echo "  $*"; }
# said when the script is run by hand; the agent's installer has its own last lines
detail() { [ "${CMD_QUIET:-}" = quiet ] || note "$*"; }
answers() { curl -fsS -m 5 -o /dev/null "http://${1}/metrics" 2>/dev/null; }

[ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }
command -v systemctl >/dev/null || { echo "no systemd here — these exporters are for Linux servers with systemd" >&2; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  for u in cmd-ipmi-exporter cmd-smartctl-exporter; do
    [ -e "$UNITS/$u.service" ] || continue
    systemctl disable --now "$u" >/dev/null 2>&1 || true
    rm -f "${UNITS:?}/$u.service"
    note "$u removed"
  done
  rm -f "$IPMI_BIN" "$SMART_BIN" "$IPMI_CONF"
  systemctl daemon-reload || true
  # the scrape jobs stay: a target that does not answer costs vmagent one failed request a minute, and
  # scrape.yml may carry the admin's own edits that a rewrite here could lose
  exit 0
fi

# A virtual machine or a container has no fans and no disks of its own to ask: nothing to install.
virt="$(systemd-detect-virt 2>/dev/null || true)"
if [ -n "$virt" ] && [ "$virt" != "none" ]; then
  detail "this is a virtual machine or a container ($virt) — its host has the sensors, nothing installed here"
  exit 0
fi

arch="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp:?}"' EXIT

# fetch NAME VERSION SHA BIN — the release tarball, checked, and its one binary installed as BIN
fetch() {
  local name="$1" version="$2" want="$3" bin="$4"
  [ -n "$want" ] || { note "no pinned checksum for $name on $arch — skipped"; return 1; }
  local tar="$name-$version.linux-$arch.tar.gz"
  note "fetching $name $version for $arch"
  curl -fsSL -o "$tmp/$tar" "https://github.com/prometheus-community/$name/releases/download/v$version/$tar" || { note "download failed — $name skipped"; return 1; }
  [ "$(sha256sum "$tmp/$tar" | cut -d' ' -f1)" = "$want" ] || { note "checksum mismatch for $tar — refusing to install it"; return 1; }
  tar -xzf "$tmp/$tar" -C "$tmp"
  install -m 755 "$tmp/$name-$version.linux-$arch/$name" "$bin"
  detail "$bin installed ($version, checksum verified)"
}

# pkg NAME... — the distribution's packages a tool needs (freeipmi for ipmi_exporter, smartmontools)
pkg() {
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null 2>&1
  elif command -v dnf >/dev/null; then dnf install -y -q "$@" >/dev/null 2>&1
  elif command -v zypper >/dev/null; then zypper -q -n install "$@" >/dev/null 2>&1
  else return 1; fi
}

# unit NAME DESCRIPTION EXEC — a hardened root unit of CMD's own name
unit() {
  cat > "$UNITS/$1.service" <<UNITFILE
[Unit]
Description=$2 (installed by CMD)
After=network.target

[Service]
ExecStart=$3
Restart=on-failure
# freeipmi keeps its sensor cache under \$HOME, and the home folders are walled off below: a writable
# folder of the unit's own stands in for it
CacheDirectory=%N
Environment=HOME=/var/cache/%N
NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNITFILE
}

added=""
scrape_job() {   # NAME TARGET — once, so a second run or an admin's own job is not doubled
  [ -e "$SCRAPE" ] || return 0
  grep -q "'$2'" "$SCRAPE" && return 0
  printf '\n  # %s — added by install-hw-exporters.sh\n  - job_name: %s\n    static_configs:\n      - targets: [%s]\n' "$1" "$1" "'$2'" >> "$SCRAPE"
  added=1
}

# Metrics are read every 5 seconds, and a controller that needs longer than that to answer would never be read in
# time. Such a one gets an interval of its own, once.
slow_job() {   # NAME TARGET
  local took
  [ -e "$SCRAPE" ] || return 0
  grep -A1 "^  - job_name: $1\$" "$SCRAPE" | grep -q scrape_interval && return 0
  took="$(curl -s -o /dev/null -m 20 -w '%{time_total}' "http://$2/metrics" 2>/dev/null || echo 20)"
  awk -v t="$took" 'BEGIN { exit !(t > 3) }' || return 0
  sed -i "s/^  - job_name: $1\$/&\n    scrape_interval: 30s\n    scrape_timeout: 20s/" "$SCRAPE"
  added=1
  detail "$1 takes ${took}s to answer — read every 30 seconds"
}

failed=""

# ── IPMI ──────────────────────────────────────────────────────────────────────────────────────────
# The BMC is reached through the kernel's IPMI driver; it is loaded on demand on most servers and only
# shows up as /dev/ipmi0 once it is. A desktop has no BMC at all, and then there is nothing to read.
modprobe ipmi_devintf >/dev/null 2>&1 || true
modprobe ipmi_si >/dev/null 2>&1 || true
if [ ! -e /dev/ipmi0 ] && [ ! -e /dev/ipmi/0 ] && [ ! -e /dev/ipmidev/0 ]; then
  detail "IPMI: no BMC on this machine (/dev/ipmi0) — fans and power are not readable here, skipped"
elif answers "$IPMI_LISTEN"; then
  detail "IPMI: something already answers on $IPMI_LISTEN — left alone"
  scrape_job ipmi "$IPMI_LISTEN"
else
  command -v ipmimonitoring >/dev/null || pkg freeipmi-tools || pkg freeipmi || true
  if ! command -v ipmimonitoring >/dev/null; then
    note "IPMI: freeipmi is not installed and could not be — install freeipmi and run this again"; failed=1
  elif fetch ipmi_exporter "$IPMI_VERSION" "$(sha256_of ipmi_exporter "$arch")" "$IPMI_BIN"; then
    cat > "$IPMI_CONF" <<'CONF'
# ipmi_exporter, local BMC. Written by CMD (agent/install-hw-exporters.sh).
modules:
  default:
    collectors: [bmc, ipmi, dcmi, chassis]
CONF
    unit cmd-ipmi-exporter "ipmi_exporter: fans, temperatures and power from this server's BMC" \
      "$IPMI_BIN --config.file=$IPMI_CONF --web.listen-address=$IPMI_LISTEN --freeipmi.path=$(dirname "$(command -v ipmimonitoring)")"
    systemctl daemon-reload
    systemctl enable --now cmd-ipmi-exporter >/dev/null 2>&1 || true
    systemctl restart cmd-ipmi-exporter >/dev/null 2>&1 || true
    scrape_job ipmi "$IPMI_LISTEN"
  else
    failed=1
  fi
fi

# ── SMART ─────────────────────────────────────────────────────────────────────────────────────────
if answers "$SMART_LISTEN"; then
  detail "SMART: something already answers on $SMART_LISTEN — left alone"
  scrape_job smartctl "$SMART_LISTEN"
else
  command -v smartctl >/dev/null || pkg smartmontools || true
  if ! command -v smartctl >/dev/null; then
    note "SMART: smartmontools is not installed and could not be — install it and run this again"; failed=1
  elif fetch smartctl_exporter "$SMART_VERSION" "$(sha256_of smartctl_exporter "$arch")" "$SMART_BIN"; then
    unit cmd-smartctl-exporter "smartctl_exporter: health, temperature and wear of this server's disks" \
      "$SMART_BIN --web.listen-address=$SMART_LISTEN --smartctl.path=$(command -v smartctl) --smartctl.interval=120s"
    systemctl daemon-reload
    systemctl enable --now cmd-smartctl-exporter >/dev/null 2>&1 || true
    systemctl restart cmd-smartctl-exporter >/dev/null 2>&1 || true
    scrape_job smartctl "$SMART_LISTEN"
  else
    failed=1
  fi
fi

slow_job ipmi "$IPMI_LISTEN"

if [ -n "$added" ]; then
  systemctl restart cmd-vmagent >/dev/null 2>&1 || true
  detail "added to $SCRAPE — CMD's vmagent reads them from now on"
fi

# ── Did it work ───────────────────────────────────────────────────────────────────────────────────
sleep 2
for pair in "cmd-ipmi-exporter:$IPMI_LISTEN" "cmd-smartctl-exporter:$SMART_LISTEN"; do
  u="${pair%%:*}"; at="${pair#*:}"
  [ -e "$UNITS/$u.service" ] || continue
  if answers "$at"; then detail "$u answers on $at"
  else note "$u is $(systemctl is-active "$u" 2>/dev/null || true) and nothing answers on $at — journalctl -u $u -n 20"; failed=1; fi
done
[ -z "$failed" ]
