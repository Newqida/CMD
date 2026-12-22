#!/bin/bash
# Metrics on a server that was installed from the package.
#
# The package road deliberately stops at the files: the invitation belongs to an admin, not to a package
# manager, so `apt install` leaves the server unenrolled. Metrics were left behind in the same step and
# never picked up again — the package carries cmd-vmagent.service, and nothing that unit needs: no vmagent
# binary, no account to run it under, no scrape list, no settings. A packaged server therefore reported its
# iron and showed no numbers, with nothing on the machine to say why. This is the missing step, and it is
# one command:
#
#   /usr/share/cmd-agent/setup-metrics.sh
#
# It is the same arrangement `install.sh` makes on the other two roads — vmagent under its own unprivileged
# account, scraping 127.0.0.1 only, pushing remote-write to the hub with this server's own token, queueing
# on disk while the hub is away. The binary comes from the hub the server is already enrolled with, which
# is the one address it is known to reach.
#
#   --scrape host:port   one more local exporter, repeatable
#   --queue 2GB          how much of the queue may sit on disk (default 1GB)
#   --force              rewrite scrape.yml and the settings file instead of leaving them alone
set -euo pipefail

scrapes=""; queue="1GB"; force=""
while [ $# -gt 0 ]; do
  case "$1" in
    --scrape) scrapes="$scrapes ${2:?--scrape host:port}"; shift 2 ;;
    --queue)  queue="${2:?--queue SIZE}"; shift 2 ;;
    --force)  force=1; shift ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

die() { echo "metrics: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root: it writes a system account, a unit and files under /etc"
command -v systemctl >/dev/null || die "needs systemd; run vmagent yourself (the flags are in cmd-vmagent.service)"
[ -s /var/lib/cmd-agent/token ] || die "this server is not enrolled yet — there is no token to push with.
  cmd-agent enrol --hub https://<hub> --token cmd-enrol-..."

hub=""
[ -r /etc/default/cmd-agent ] && hub="$(sed -n 's/^CMD_HUB_URL=//p' /etc/default/cmd-agent | tail -1)"
[ -n "$hub" ] || die "no CMD_HUB_URL in /etc/default/cmd-agent — enrol the server first"
hub="${hub%/}"

# Where the unit expects the binary. The packaged unit says /usr/bin, the script install says
# /usr/local/bin, and putting it in the other place is a service that starts and immediately does not.
unit="$(systemctl show -p FragmentPath --value cmd-vmagent 2>/dev/null || true)"
vmpath=/usr/local/bin/vmagent
if [ -n "$unit" ] && [ -r "$unit" ]; then
  vmpath="$(sed -n 's|^ExecStart=\([^ ]*\).*|\1|p' "$unit" | head -1)"
  [ -n "$vmpath" ] || vmpath=/usr/local/bin/vmagent
else
  die "cmd-vmagent.service is not installed — this script is for a server installed from the package"
fi

arch="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"
platform="linux-$arch"

if [ -x "$vmpath" ] && [ -z "$force" ]; then
  echo "vmagent is already at $vmpath — left alone (--force fetches it again)"
else
  command -v curl >/dev/null || die "curl is needed to fetch vmagent from $hub"
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  echo "fetching vmagent for $platform from $hub"
  curl -fsSL -o "$tmp/vmagent" "$hub/install/vmagent-$platform" \
    || die "the hub has no vmagent for $platform — run agent/fetch-vmagent.sh on the CMD host"
  # The checksum travels the same connection as the binary, so this catches a torn download, not a tampered
  # one — TLS is what answers for the second. Said plainly, as the bootstrap says it.
  if sum="$(curl -fsSL "$hub/install/vmagent-$platform.sha256" 2>/dev/null)" && [ -n "$sum" ]; then
    echo "$sum  $tmp/vmagent" | sha256sum -c - >/dev/null \
      || die "the download does not match the hub's checksum — try again"
  fi
  install -m 755 "$tmp/vmagent" "$vmpath"
  echo "installed $vmpath ($("$vmpath" -version 2>&1 | head -1))"
fi

getent group cmd-agent >/dev/null || groupadd --system cmd-agent
getent passwd cmd-vmagent >/dev/null || \
  useradd --system --no-create-home --home-dir /var/lib/cmd-vmagent --shell /usr/sbin/nologin cmd-vmagent

# The token stays in ONE file and vmagent reads it through the group, so re-enrolling cannot break metrics.
# The package leaves /var/lib/cmd-agent at 700 root, which is right until something else has to read it.
chgrp cmd-agent /var/lib/cmd-agent /var/lib/cmd-agent/token
chmod 750 /var/lib/cmd-agent
chmod 640 /var/lib/cmd-agent/token
usermod -aG cmd-agent cmd-vmagent
for f in /var/lib/cmd-agent/client.key /var/lib/cmd-agent/client.crt /var/lib/cmd-agent/hub-ca.crt; do
  [ -s "$f" ] || continue
  chgrp cmd-agent "$f"
  case "$f" in *.key) chmod 640 "$f" ;; *) chmod 644 "$f" ;; esac
done

install -d -m 700 -o cmd-vmagent -g cmd-vmagent /var/lib/cmd-vmagent /var/lib/cmd-vmagent/queue
install -d -m 755 /etc/cmd-vmagent
template=/usr/share/cmd-agent/vmagent-scrape.yml
[ -r "$template" ] || die "no $template — is the cmd-agent package installed?"
if [ ! -e /etc/cmd-vmagent/scrape.yml ] || [ -n "$force" ]; then
  install -m 644 "$template" /etc/cmd-vmagent/scrape.yml
  for t in $scrapes; do
    printf '\n  - job_name: %s\n    static_configs:\n      - targets: [%s]\n' \
      "extra-${t%%:*}-${t##*:}" "'$t'" >> /etc/cmd-vmagent/scrape.yml
  done
  echo "wrote /etc/cmd-vmagent/scrape.yml"
elif grep -qx '  scrape_interval: 30s' /etc/cmd-vmagent/scrape.yml && grep -qx '  scrape_timeout: 10s' /etc/cmd-vmagent/scrape.yml; then
  # every 5 seconds since agent 0.5.0 — only the two lines this script itself used to write
  sed -i 's/^  scrape_interval: 30s$/  scrape_interval: 5s/; s/^  scrape_timeout: 10s$/  scrape_timeout: 5s/' /etc/cmd-vmagent/scrape.yml
  echo "/etc/cmd-vmagent/scrape.yml: metrics are read every 5 seconds now"
else
  echo "/etc/cmd-vmagent/scrape.yml already exists — left alone (--force overwrites it)"
fi

# Where the metrics go, and with what. A server that got a client certificate pushes to the agents' own
# listener and presents the certificate there; without one, everything goes to the hub as it is.
murl="$hub/api/agent/metrics"
extra=""
if [ -s /var/lib/cmd-agent/client.crt ] && [ -s /var/lib/cmd-agent/hub-mtls-url ]; then
  murl="$(cat /var/lib/cmd-agent/hub-mtls-url)/api/agent/metrics"
  extra="-remoteWrite.tlsCertFile=/var/lib/cmd-agent/client.crt -remoteWrite.tlsKeyFile=/var/lib/cmd-agent/client.key -remoteWrite.tlsCAFile=/var/lib/cmd-agent/hub-ca.crt"
fi

mconf=/etc/default/cmd-vmagent
if [ ! -e "$mconf" ] || [ -n "$force" ]; then
  umask 077
  cat > "$mconf" <<CONF
# CMD metrics. vmagent scrapes /etc/cmd-vmagent/scrape.yml and pushes remote-write to the hub.
CMD_HUB_URL=${hub}
CMD_AGENT_TOKEN_FILE=/var/lib/cmd-agent/token
# where the remote-write goes: the hub, or the agents' own listener when this server speaks mutual TLS
CMD_METRICS_URL=${murl}
# how much of the queue may sit on disk while the hub is unreachable
CMD_METRICS_QUEUE=${queue}
# extra vmagent flags, split on spaces (e.g. -remoteWrite.tlsInsecureSkipVerify=true)
CMD_METRICS_EXTRA=${extra}
CONF
  echo "wrote $mconf"
else
  umask 077
  tmp2="$(mktemp)"
  grep -v -E '^(CMD_METRICS_URL|CMD_METRICS_EXTRA)=' "$mconf" > "$tmp2"
  printf 'CMD_METRICS_URL=%s\nCMD_METRICS_EXTRA=%s\n' "$murl" "$extra" >> "$tmp2"
  if cmp -s "$tmp2" "$mconf"; then
    rm -f "$tmp2"; echo "$mconf already matches — left alone"
  else
    cat "$tmp2" > "$mconf"; rm -f "$tmp2"
    echo "$mconf: metrics address and TLS flags brought up to date (the rest left alone)"
  fi
fi

systemctl daemon-reload
systemctl enable --now cmd-vmagent
sleep 2
echo "metrics: cmd-vmagent is $(systemctl is-active cmd-vmagent)"

# The exporter vmagent reads, without which all of the above carries nothing. A server whose exporter lives
# somewhere else is a normal case and not a fault, so the note has to tell the two apart: scrape.yml is
# asked what it actually points at before anybody is told to go and install something.
if ! curl -fsS -m 3 -o /dev/null http://127.0.0.1:9100/metrics 2>/dev/null; then
  others="$(grep -o "targets: *\[[^]]*\]" /etc/cmd-vmagent/scrape.yml 2>/dev/null \
    | grep -v "127.0.0.1:9100" | grep -v "127.0.0.1:8429" || true)"
  if [ -n "$others" ]; then
    echo "note: nothing answers on 127.0.0.1:9100, and scrape.yml names other targets — nothing to do if"
    echo "      that is deliberate:"
    echo "$others" | sed 's/^/        /'
  else
    echo "note: nothing answers on 127.0.0.1:9100 — install your distribution's node_exporter"
    echo "      (prometheus-node-exporter on Debian and Ubuntu), or pass --scrape for an exporter elsewhere;"
    echo "      until something answers, the server's page in CMD stays without numbers"
  fi
fi
