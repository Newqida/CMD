#!/usr/bin/env bash
# Installs the CMD agent on this server and enrols it. Run as root:
#
#   ./install.sh --hub https://cmd.example.com --token cmd-enrol-…
#   ./install.sh --hub … --token … --device srv-01     # bind it to a registry device straight away
#   ./install.sh --hub … --token … --scrape 127.0.0.1:9104   # one more local exporter to read
#   ./install.sh --hub … --token … --no-metrics              # inventory only, no vmagent
#
# What it does: puts the binary in /usr/local/bin, writes /etc/default/cmd-agent (never overwriting it),
# enrols the server (one-time token → this server's own token in /var/lib/cmd-agent/token, mode 600),
# sends the first snapshot and enables the hourly timer.
# Then, if dist/ holds a vmagent (see fetch-vmagent.sh), it also sets up metrics: vmagent as a service
# under its own unprivileged user, scraping 127.0.0.1 and pushing remote-write to the hub.
# Running it again is safe: the settings file, the token and scrape.yml are left alone unless --force is given.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

hub=""; token=""; device=""; insecure=""; force=""; metrics="1"; queue="1GB"; scrapes=""
while [ $# -gt 0 ]; do
  case "$1" in
    --hub) hub="$2"; shift 2 ;;
    --token) token="$2"; shift 2 ;;
    --device) device="$2"; shift 2 ;;
    --insecure) insecure="1"; shift ;;
    --force) force="1"; shift ;;
    --no-metrics) metrics=""; shift ;;
    --metrics-queue) queue="$2"; shift 2 ;;
    --scrape) scrapes="$scrapes $2"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }
[ -n "$hub" ] || { echo "--hub is required" >&2; exit 1; }

binary="$(ls -1 dist/cmd-agent-*-linux-"$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" 2>/dev/null | tail -1 || true)"
[ -n "$binary" ] || { echo "no binary for this architecture in dist/ — run ./build.sh first" >&2; exit 1; }

install -m 755 "$binary" /usr/local/bin/cmd-agent
install -d -m 700 /var/lib/cmd-agent
echo "installed /usr/local/bin/cmd-agent ($(/usr/local/bin/cmd-agent version))"

conf=/etc/default/cmd-agent
if [ ! -e "$conf" ] || [ -n "$force" ]; then
  umask 077
  cat > "$conf" <<CONF
# CMD agent. The hub address and how often a snapshot is sent.
CMD_HUB_URL=${hub}
CMD_AGENT_DEVICE=${device}
CMD_AGENT_INTERVAL=3600
CMD_AGENT_SPOOL=/var/lib/cmd-agent/spool
CMD_AGENT_TOKEN_FILE=/var/lib/cmd-agent/token
# 1 — accept a hub certificate that cannot be verified (a self-signed one on an internal address)
CMD_AGENT_INSECURE=${insecure:-0}
CONF
  echo "wrote $conf"
else
  echo "$conf already exists — left alone (--force overwrites it)"
fi

if [ -s /var/lib/cmd-agent/token ] && [ -z "$force" ]; then
  echo "this server is already enrolled — left alone (--force enrols it again)"
elif [ -n "$token" ]; then
  /usr/local/bin/cmd-agent enrol --token "$token"
else
  echo "no --token given, so the server is not enrolled yet; enrol it with:" >&2
  echo "  cmd-agent enrol --token cmd-enrol-…" >&2
fi

if [ -s /var/lib/cmd-agent/token ]; then
  /usr/local/bin/cmd-agent once && echo "first snapshot sent"
fi

# a re-enrol gives the server a NEW token; vmagent reads the file once at start, so it has to be told
if command -v systemctl >/dev/null && systemctl is-enabled cmd-vmagent >/dev/null 2>&1; then
  systemctl try-restart cmd-vmagent && echo "cmd-vmagent restarted with the current token"
fi

if command -v systemctl >/dev/null; then
  install -m 644 cmd-agent.service cmd-agent.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now cmd-agent.timer
  echo "timer enabled: $(systemctl is-active cmd-agent.timer)"
else
  echo "no systemd here — run 'cmd-agent once' from cron, or 'cmd-agent run' as a service"
fi

# ---------------------------------------------------------------------------------------------------
# Metrics: vmagent next to the agent. Not our code — vmagent already does the on-disk queue, the
# retries and the relabelling, and CMD's own VictoriaMetrics is the receiver. The agent's token is
# what authorises the push, so revoking the server in CMD stops its metrics too.
# ---------------------------------------------------------------------------------------------------
vmbin="$(ls -1 dist/vmagent-*-linux-"$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" 2>/dev/null | tail -1 || true)"

if [ -z "$metrics" ]; then
  echo "metrics: skipped (--no-metrics)"
elif [ -z "$vmbin" ]; then
  echo "metrics: no vmagent in dist/ for this architecture — run ./fetch-vmagent.sh on the CMD host and copy this folder over again"
elif ! command -v systemctl >/dev/null; then
  echo "metrics: needs systemd; run vmagent yourself (the flags are in cmd-vmagent.service)" >&2
elif [ ! -s /var/lib/cmd-agent/token ]; then
  echo "metrics: skipped — the server is not enrolled yet, so there is no token to send" >&2
else
  getent group cmd-agent >/dev/null || groupadd --system cmd-agent
  getent passwd cmd-vmagent >/dev/null ||     useradd --system --no-create-home --home-dir /var/lib/cmd-vmagent --shell /usr/sbin/nologin cmd-vmagent

  # the token stays in ONE file; vmagent reads it through the group, so re-enrolling cannot break metrics
  chgrp cmd-agent /var/lib/cmd-agent /var/lib/cmd-agent/token
  chmod 750 /var/lib/cmd-agent
  chmod 640 /var/lib/cmd-agent/token
  usermod -aG cmd-agent cmd-vmagent

  install -m 755 "$vmbin" /usr/local/bin/vmagent
  echo "installed /usr/local/bin/vmagent ($(/usr/local/bin/vmagent -version 2>&1 | head -1))"

  install -d -m 700 -o cmd-vmagent -g cmd-vmagent /var/lib/cmd-vmagent /var/lib/cmd-vmagent/queue
  install -d -m 755 /etc/cmd-vmagent
  if [ ! -e /etc/cmd-vmagent/scrape.yml ] || [ -n "$force" ]; then
    install -m 644 vmagent-scrape.yml /etc/cmd-vmagent/scrape.yml
    for t in $scrapes; do
      printf '\n  - job_name: %s\n    static_configs:\n      - targets: [%s]\n' \
        "extra-${t%%:*}-${t##*:}" "'$t'" >> /etc/cmd-vmagent/scrape.yml
    done
    echo "wrote /etc/cmd-vmagent/scrape.yml"
  else
    echo "/etc/cmd-vmagent/scrape.yml already exists — left alone (--force overwrites it)"
  fi

  mconf=/etc/default/cmd-vmagent
  extra=""
  [ -n "$insecure" ] && extra="-remoteWrite.tlsInsecureSkipVerify=true"
  if [ ! -e "$mconf" ] || [ -n "$force" ]; then
    umask 077
    cat > "$mconf" <<CONF
# CMD metrics. vmagent scrapes /etc/cmd-vmagent/scrape.yml and pushes remote-write to the hub.
CMD_HUB_URL=${hub}
CMD_AGENT_TOKEN_FILE=/var/lib/cmd-agent/token
# how much of the queue may sit on disk while the hub is unreachable
CMD_METRICS_QUEUE=${queue}
# extra vmagent flags, split on spaces (e.g. -remoteWrite.tlsInsecureSkipVerify=true)
CMD_METRICS_EXTRA=${extra}
CONF
    echo "wrote $mconf"
  else
    echo "$mconf already exists — left alone (--force overwrites it)"
  fi

  install -m 644 cmd-vmagent.service /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now cmd-vmagent
  sleep 2
  echo "metrics: cmd-vmagent is $(systemctl is-active cmd-vmagent)"
  if ! curl -fsS -m 3 -o /dev/null http://127.0.0.1:9100/metrics 2>/dev/null; then
    echo "  note: nothing answers on 127.0.0.1:9100 — install node_exporter and the metrics start flowing by themselves"
  fi
fi
