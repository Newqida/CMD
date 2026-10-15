#!/usr/bin/env bash
# Установка одного сборщика метрик CMD на целевую машину. Запускать на ней от root из каталога deploy/:
#   ./install-exporter.sh hw-textfile     # сервер с дисковой полкой: отсеки, БП, вентиляторы, SAS-линии   (модуль enclosure)
#   ./install-exporter.sh sw-textfile     # любой Linux с доступом к свитчу по SNMP                       (модуль switch)
#   ./install-exporter.sh flow-exporter   # шлюз: «кто → кому → порт» из conntrack                         (модуль flows)
# Скрипт пишет файл *.prom для node_exporter — тот должен быть запущен с
#   --collector.textfile.directory=/var/lib/node_exporter/textfile
# Повторный запуск безопасен: файл настроек /etc/default/<имя> не перезаписывается.
set -euo pipefail
name="${1:-}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/exporters/$name"
[[ -n "$name" && -d "$here" ]] || { echo "использование: $0 hw-textfile|sw-textfile|flow-exporter" >&2; exit 1; }
[[ $EUID -eq 0 ]] || { echo "нужен root" >&2; exit 1; }

need() { command -v "$1" >/dev/null || echo "  ! не найдено: $1 — установите пакет $2"; }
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
    hw-textfile) printf '# см. комментарий в /usr/local/bin/hw-textfile.py\nHW_SHELF_MODEL=\nHW_SHELF_LABEL=shelf\nHW_SERVER_LABEL=server\n' > "$conf" ;;
    sw-textfile) printf '# SNMP только на чтение\nSNMP_HOST=\nSNMP_COMMUNITY=\nSNMP_NAME=switch\nSNMP_PORTS=24\n' > "$conf"; chmod 600 "$conf" ;;
  esac
  [[ -e "$conf" ]] && echo "создан $conf — заполните его"
fi

systemctl daemon-reload
if [[ -e "/etc/systemd/system/$name.timer" ]]; then
  systemctl enable --now "$name.timer"
  systemctl start "$name.service" || echo "  ! первый запуск не удался — проверьте $conf и: journalctl -u $name -n 20"
else
  systemctl enable --now "$name.service"
fi
if ! pgrep -af node_exporter | grep -q -- "--collector.textfile.directory"; then
  echo "  ! node_exporter запущен без --collector.textfile.directory=/var/lib/node_exporter/textfile — метрики не попадут в Prometheus"
fi
echo "готово: $name. Файлы метрик: $(ls /var/lib/node_exporter/textfile/ 2>/dev/null | tr '\n' ' ')"
