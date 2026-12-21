#!/usr/bin/env bash
# Installs node_exporter on this server, so that the machine's own metrics exist at all. Run as root:
#
#   ./install-node-exporter.sh                      # the distro package where there is one, else the pinned release
#   CMD_NODE_EXPORTER_LISTEN=0.0.0.0:9100 ./install-node-exporter.sh   # let other machines scrape it too
#   ./install-node-exporter.sh --uninstall          # only what this script put there
#
# Why this is here at all: CMD's own vmagent scrapes 127.0.0.1:9100 and pushes what it finds to the hub,
# and until something answers there, a server appears in CMD with its iron and no graphs. Everything
# else about metrics was automatic and this one step was a sentence in the output asking the admin to go
# and install something — which is the kind of step that never gets done.
#
# It is not CMD's code and CMD does not pretend otherwise: node_exporter is the Prometheus project's, and
# this installs it the way the machine would want it installed — the distribution's package where the
# distribution has one, and otherwise the upstream release, pinned and checked against its SHA-256.
#
# Loopback by default. CMD does not scrape this server from outside; vmagent reads it from the machine
# itself and pushes. A machine that is also scraped by somebody else's Prometheus sets
# CMD_NODE_EXPORTER_LISTEN — and a machine that already has an exporter answering on 9100 is left alone
# entirely, so this cannot disturb a site that already monitors its iron its own way.
set -euo pipefail

VERSION="1.13.1"
# From sha256sums.txt of the release. A download that does not match these is thrown away: the one thing
# worse than no metrics is a binary from the internet that nobody checked.
SHA256_amd64="5c00c5234f1ee45900b25539a5a0ab82146a098c15c16a4ec3bc855b597a6477"
SHA256_arm64="96d82b3b261803f89815b325601cbbc58f49cd8265617bfde1527211934bdd48"

LISTEN="${CMD_NODE_EXPORTER_LISTEN:-127.0.0.1:9100}"
# The same folder install-exporter.sh writes its *.prom files into: CMD's own collectors (disk shelves,
# switches over SNMP, flows) are textfiles, and they only reach anybody if the exporter reads them.
TEXTFILE="/var/lib/node_exporter/textfile"
UNIT="/etc/systemd/system/node_exporter.service"
BIN="/usr/local/bin/node_exporter"
DEFAULTS="/etc/default/prometheus-node-exporter"

note() { echo "  $*"; }
# said when the script is run by hand; the agent's installer has its own last lines
detail() { [ "${CMD_QUIET:-}" = quiet ] || note "$*"; }

answers() { curl -fsS -m 3 -o /dev/null "http://${1}/metrics" 2>/dev/null; }

if [ "${1:-}" = "--uninstall" ]; then
  [ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }
  if [ -e "$UNIT" ]; then
    systemctl disable --now node_exporter >/dev/null 2>&1 || true
    rm -f "${UNIT:?}"
    systemctl daemon-reload || true
    note "node_exporter.service removed"
  fi
  [ -e "$BIN" ] && { rm -f "${BIN:?}"; note "$BIN removed"; }
  # The textfile folder stays: what is in it was written by CMD's collectors, not by this script, and a
  # package install of the exporter is the distribution's to remove.
  note "if the distribution's package is installed, remove it the distribution's way"
  exit 0
fi

[ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }
command -v systemctl >/dev/null || { echo "no systemd here — install node_exporter the way this machine runs services" >&2; exit 1; }

# 1. Somebody is already there. This is the common case on a machine that is monitored already, and
#    touching it would be the one thing this script must not do.
if answers "127.0.0.1:9100"; then
  detail "something already answers on 127.0.0.1:9100 — left alone"
  exit 0
fi

# What this script installs, it writes down. Without that record a teardown cannot tell an exporter CMD
# added from the one a client was already running, and the safe answer — leave it — means every repeat
# install on a test machine reuses a half-configured exporter. A client's monitoring is not ours to
# delete; ours is not theirs to inherit.
OWNED="/var/lib/cmd-agent/exporter-installed-by-cmd"
# Asked per road, not once for all of them. The two roads below install two different things, and a
# machine can hold one of them without the other: on a server whose own exporter is the pinned release at
# $BIN, the package road still installs a second exporter, and a single "is there an exporter anywhere"
# flag then refuses to write the record for a package CMD did put there. The teardown reads that record,
# so the package stayed behind for good while the output claimed CMD had installed none of them.
had_package=""
if command -v prometheus-node-exporter >/dev/null 2>&1 || [ -x /usr/bin/prometheus-node-exporter ]; then
  had_package=1
fi
# A binary or a unit of that name which CMD did not write down is somebody's own exporter, on a port of its own
foreign=""
if [ -e "$BIN" ] || [ -e "$UNIT" ]; then
  [ "$(cat "$OWNED" 2>/dev/null || true)" = upstream ] || foreign=1
fi
mark_owned() {
  # What this road installed is what it may claim — never the exporter the machine already had.
  case "$1" in
    package) [ -n "$had_package" ] && return 0 ;;
  esac
  install -d -m 755 /var/lib/cmd-agent
  printf '%s\n' "$1" > "$OWNED"
  detail "written down as CMD's own ($OWNED): the teardown removes it, and leaves alone one it did not add"
}

install -d -m 755 "$TEXTFILE"
# cpu.info is off in node_exporter by default, and it is the only place the CPU model is in the metrics:
# a server's page names its processor from it when there is no Proxmox to ask (app lib/agentDashboard.ts)
args="--web.listen-address=$LISTEN --collector.textfile.directory=$TEXTFILE --collector.cpu.info"

# 2. The distribution's package, where the distribution has one worth having. Debian and Ubuntu do, with
#    their own user and unit; the arguments go into /etc/default, which is never overwritten if it is
#    already there — somebody may have put their own flags in it.
if command -v apt-get >/dev/null; then
  # without the recommended collectors: a dozen timers, of which the ipmitool one fails every minute in a container
  detail "installing the prometheus-node-exporter package"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends prometheus-node-exporter >/dev/null 2>&1 || {
    note "the package would not install — falling back to the upstream release"
  }
fi

if command -v prometheus-node-exporter >/dev/null || [ -x /usr/bin/prometheus-node-exporter ]; then
  # Debian ships this file with an empty ARGS="" in it, so "is it there" is the wrong question: the
  # question is whether somebody has put arguments in it. Arguments that are already there are theirs
  # and are left alone; an empty ARGS line is filled in rather than joined by a second one, because two
  # ARGS lines work by the accident of the last one winning.
  if [ -e "$DEFAULTS" ] && grep -qE '^ARGS="[^"]+"' "$DEFAULTS"; then
    detail "$DEFAULTS already carries its own arguments — left alone"
  elif [ -e "$DEFAULTS" ] && grep -q '^ARGS=' "$DEFAULTS"; then
    # The comment goes on a line of its own, and that is not a matter of taste: systemd reads this file
    # as an EnvironmentFile and does not strip a trailing comment after the value, so `ARGS="…"  # why`
    # reaches the exporter as an argument and it exits with "unexpected CMD:, try --help". The service
    # then fails, nothing answers on 9100, and the install looks like it worked. CI found it on a real
    # machine; a container that only sources the file with sh never will.
    sed -i "s|^ARGS=.*|# CMD reads this exporter from the machine itself and pushes, so the loopback is enough.\nARGS=\"$args\"|" "$DEFAULTS"
    detail "$DEFAULTS: the empty ARGS filled in — $LISTEN, textfiles from $TEXTFILE"
  else
    printf '# Written by CMD (agent/install-node-exporter.sh). CMD reads this exporter from the machine\n# itself and pushes what it finds, so the loopback is enough; widen it if somebody else scrapes too.\nARGS="%s"\n' "$args" >> "$DEFAULTS"
    detail "$DEFAULTS: listening on $LISTEN, textfiles from $TEXTFILE"
  fi
  systemctl enable --now prometheus-node-exporter >/dev/null 2>&1 || true
  systemctl restart prometheus-node-exporter >/dev/null 2>&1 || true
  service="prometheus-node-exporter"
  mark_owned package
else
  # 3. The upstream release, pinned. Same road the native install takes for Node and VictoriaMetrics.
  if [ -n "$foreign" ]; then
    note "this machine has a node_exporter of its own ($BIN) — left alone, and CMD's own could not be installed beside it"
    note "  install the distribution's package and run this again, or let yours answer on 127.0.0.1:9100 too"
    exit 1
  fi
  arch="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"
  eval "want=\${SHA256_$arch:-}"
  [ -n "$want" ] || { echo "no pinned checksum for $arch — install node_exporter by hand" >&2; exit 1; }

  tmp="$(mktemp -d)"
  trap 'rm -rf "${tmp:?}"' EXIT
  tar="node_exporter-$VERSION.linux-$arch.tar.gz"
  note "fetching node_exporter $VERSION for $arch"
  curl -fsSL -o "$tmp/$tar" "https://github.com/prometheus/node_exporter/releases/download/v$VERSION/$tar"
  got="$(sha256sum "$tmp/$tar" | cut -d' ' -f1)"
  [ "$got" = "$want" ] || { echo "checksum mismatch for $tar — refusing to install it" >&2; exit 1; }
  tar -xzf "$tmp/$tar" -C "$tmp"
  install -m 755 "$tmp/node_exporter-$VERSION.linux-$arch/node_exporter" "$BIN"
  detail "$BIN installed ($VERSION, checksum verified)"

  getent passwd node_exporter >/dev/null || useradd --system --no-create-home --home-dir /var/lib/node_exporter --shell /usr/sbin/nologin node_exporter
  chown -R node_exporter:node_exporter /var/lib/node_exporter

  if [ -e "$UNIT" ]; then
    detail "$UNIT is already there — left alone"
  else
    cat > "$UNIT" <<UNITFILE
[Unit]
Description=Prometheus node_exporter (installed by CMD)
Documentation=https://github.com/prometheus/node_exporter
After=network.target

[Service]
User=node_exporter
Group=node_exporter
ExecStart=$BIN $args
Restart=on-failure
# It reads the kernel's own counters and nothing else needs to be reachable from it.
NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=$TEXTFILE
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNITFILE
    detail "$UNIT written"
  fi
  systemctl daemon-reload
  systemctl enable --now node_exporter >/dev/null 2>&1 || true
  service="node_exporter"
  mark_owned upstream
fi

# 4. Did it work. A service that is running but answers nothing is the failure worth naming.
sleep 1
if answers "${LISTEN/0.0.0.0/127.0.0.1}"; then
  detail "metrics: $service answers on $LISTEN — CMD's vmagent will pick them up within the minute"
else
  state="$(systemctl is-active "$service" 2>/dev/null || true)"
  note "metrics: $service is ${state:-unknown} and nothing answers on $LISTEN"
  note "  what it says: journalctl -u $service -n 20"
  # Not exit 0. A service that was installed and does not answer is a failure, and install.sh turns this
  # into its own note rather than stopping the enrolment over it — but something has to say so out loud,
  # or the install reads as if the metrics are on their way when they are not.
  exit 1
fi
