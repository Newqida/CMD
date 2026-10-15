#!/usr/bin/env bash
# Installs one CMD metric collector on the target machine. Run it there as root from the deploy/ folder:
#   ./install-exporter.sh hw-textfile     # server with a disk shelf: bays, PSUs, fans, SAS lanes          (enclosure module)
#   ./install-exporter.sh sw-textfile     # any Linux host that reaches the switch over SNMP              (switch module)
#   ./install-exporter.sh flow-exporter   # gateway: "who → whom → port" from conntrack                   (flows module)
# The script writes a *.prom file for node_exporter — which must run with
#   --collector.textfile.directory=/var/lib/node_exporter/textfile
# Running it again is safe: the settings file /etc/default/<name> is not overwritten.
set -euo pipefail
name="${1:-}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/exporters/$name"
[[ -n "$name" && -d "$here" ]] || { echo "usage: $0 hw-textfile|sw-textfile|flow-exporter" >&2; exit 1; }
[[ $EUID -eq 0 ]] || { echo "root is required" >&2; exit 1; }

need() { command -v "$1" >/dev/null || echo "  ! not found: $1 — install the $2 package"; }
case "$name" in
  hw-textfile)   need sg_ses "sg3-utils"; need lsscsi "lsscsi" ;;
  sw-textfile)   need snmpwalk "snmp (Debian) / net-snmp-utils (RHEL)" ;;
  flow-exporter) need conntrack "conntrack-tools (RHEL) / conntrack (Debian)" ;;
esac

install -d -m 755 /var/lib/node_exporter/textfile
install -m 755 "$here/$name.py" "/usr/local/bin/$name.py"
for u in "$here"/*.service "$here"/*.timer; do [[ -e "$u" ]] && install -m 644 "$u" /etc/systemd/system/; done

conf="/etc/default/$name"
if [[ ! -e "$conf" ]]; then
  case "$name" in
    hw-textfile) printf '# see the comment in /usr/local/bin/hw-textfile.py\nHW_SHELF_MODEL=\nHW_SHELF_LABEL=shelf\nHW_SERVER_LABEL=server\n' > "$conf" ;;
    sw-textfile) printf '# read-only SNMP\nSNMP_HOST=\nSNMP_COMMUNITY=\nSNMP_NAME=switch\nSNMP_PORTS=24\n' > "$conf"; chmod 600 "$conf" ;;
  esac
  [[ -e "$conf" ]] && echo "created $conf — fill it in"
fi

systemctl daemon-reload
if [[ -e "/etc/systemd/system/$name.timer" ]]; then
  systemctl enable --now "$name.timer"
  systemctl start "$name.service" || echo "  ! the first run failed — check $conf and: journalctl -u $name -n 20"
else
  systemctl enable --now "$name.service"
fi
if ! pgrep -af node_exporter | grep -q -- "--collector.textfile.directory"; then
  echo "  ! node_exporter runs without --collector.textfile.directory=/var/lib/node_exporter/textfile — the metrics will not reach Prometheus"
fi
echo "done: $name. Metric files: $(ls /var/lib/node_exporter/textfile/ 2>/dev/null | tr '\n' ' ')"
