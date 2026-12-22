#!/usr/bin/env bash
# Installs the CMD agent on this server and enrols it. Run as root:
#
#   ./install.sh --hub https://cmd.example.com --token cmd-enrol-…
#   ./install.sh --hub … --token … --device srv-01     # bind it to a registry device straight away
#   ./install.sh --hub … --token … --scrape 127.0.0.1:9104   # one more local exporter to read
#   ./install.sh --hub … --token … --metrics push            # default: vmagent pushes to the hub
#   ./install.sh --hub … --token … --metrics scrape          # this site's own Prometheus scrapes the server
#   ./install.sh --hub … --token … --metrics none            # inventory only (same as --no-metrics)
#   ./install.sh --hub … --token … --power                   # a collector that may also switch iron off
#   ./install.sh --hub … --token … --no-node-exporter        # do not install node_exporter here
#   ./install.sh --hub … --token … --no-hw-exporters         # nor ipmi_exporter and smartctl_exporter
#   ./install.sh --hub … --token … --terminal                # let CMD's web terminal in (SSH server + key)
#   ./install.sh --hub … --token … --no-vpn                  # stay out of the hub's private link (WireGuard)
#   ./install.sh --hub … --token … --no-proxmox              # on a Proxmox host: do not connect its CTs and VMs
#   ./install.sh --hub … --token … --auto-update             # look for a newer agent at the hub once a day
#   ./install.sh --update                                    # already enrolled: new files, same settings
#   ./install.sh --uninstall                                 # remove the agent and everything it wrote
#
# What it does: puts the binary in /usr/local/bin, writes /etc/default/cmd-agent (never overwriting it),
# enrols the server (one-time token → this server's own token in /var/lib/cmd-agent/token, mode 600),
# sends the first snapshot and enables the hourly timer.
# Then, if dist/ holds a vmagent (see fetch-vmagent.sh), it also sets up metrics: vmagent as a service
# under its own unprivileged user, scraping 127.0.0.1 and pushing remote-write to the hub.
# A copy of this folder is kept in /opt/cmd-agent, so the server can be re-installed, re-enrolled or
# cleaned up later without fetching anything again.
#
# Running it again is safe and needs no flags: settings and scrape.yml are left as they are, and the
# enrolment is only redone when it has to be — a different hub, or a hub that no longer knows this server.
# --force rewrites the settings file and scrape.yml as well.
set -euo pipefail
# Resolved before the cd, and used instead of $0 further down: $0 is whatever the caller typed, so after
# the cd a relative one points nowhere — which is exactly what happened when the hub's installer called
# this as "agent/install.sh" and the copy into /opt/cmd-agent failed on a file it could no longer see.
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "${BASH_SOURCE[0]}")"

hub=""; token=""; device=""; insecure=""; force=""; uninstall=""; metrics="push"; queue="1GB"; scrapes=""; power=""; proxmox=""; terminal=""
update=""; autoupdate=""; unsent=""; verbose=""
# what was written and started, for whoever is looking for a fault; the last lines say what matters
detail() { [ -z "$verbose" ] || echo "$@"; }
# The private link: taken when the hub offers this server a place in it (vpn.go), and then wireguard-tools
# is installed here to bring it up. --no-vpn (CMD_AGENT_VPN=0) turns the offer down.
vpn="${CMD_AGENT_VPN:-}"
# node_exporter is what makes the machine's own metrics exist; vmagent only carries them. On by default
# on the push road, because a server that reports its iron and shows no graphs is the thing people then
# write in asking about. CMD_NODE_EXPORTER=0 or --no-node-exporter leaves the machine's monitoring alone.
nodeexp="${CMD_NODE_EXPORTER:-}"
# The iron's own sensors — fans, inlet temperature, watts, every disk's SMART — come from ipmi_exporter and
# smartctl_exporter (install-hw-exporters.sh). On by default on the push road, for the same reason as
# node_exporter; a virtual machine skips itself. CMD_HW_EXPORTERS=0 or --no-hw-exporters leaves them out.
hwexp="${CMD_HW_EXPORTERS:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --hub) hub="$2"; shift 2 ;;
    --token) token="$2"; shift 2 ;;
    --device) device="$2"; shift 2 ;;
    --insecure) insecure="1"; shift ;;
    --force) force="1"; shift ;;
    # Power. The agent reports and nothing else unless this is passed on the machine itself: the hub
    # granting the right is only half of it (agent/power.go). It writes CMD_AGENT_POWER=on into the
    # settings and enables a second timer that asks the hub every half minute whether anything is waiting.
    --power) power="1"; shift ;;
    # On a Proxmox host CMD is let in to show the node and the guests and start and stop them, through the
    # tunnel (setup-proxmox.sh): a host without its guests on the page is half connected. --no-proxmox skips it.
    --proxmox) proxmox="1"; shift ;;
    --no-proxmox) proxmox="0"; shift ;;
    # Let the CMD web terminal in: an SSH server, the terminal's key, the machine in the hub's terminal list
    # (setup-terminal.sh). Off unless asked for here or answered yes at the question; --no-terminal skips that.
    --terminal) terminal="1"; shift ;;
    --no-terminal) terminal="0"; shift ;;
    --vpn) vpn="1"; shift ;;
    --no-vpn) vpn="0"; shift ;;
    --node-exporter) nodeexp="1"; shift ;;
    --no-node-exporter) nodeexp="0"; shift ;;
    --hw-exporters) hwexp="1"; shift ;;
    --no-hw-exporters) hwexp="0"; shift ;;
    --uninstall) uninstall="1"; shift ;;
    # An enrolled server gets the new files and keeps everything it was told (update.sh runs this)
    --update) update="1"; shift ;;
    --verbose) verbose="1"; shift ;;       # every file and service, one line each
    --auto-update) autoupdate="1"; shift ;;
    --no-auto-update) autoupdate="0"; shift ;;
    --no-metrics) metrics="none"; shift ;;
    # How this server's metrics reach anybody (platform plan, stage 4):
    #   push   — vmagent on this server pushes remote-write to the hub. The default, and the only mode in
    #            which CMD shows this server's graphs without anything else being set up.
    #   scrape — nothing is installed here: the site's own Prometheus scrapes the exporters on this server.
    #            CMD then has no metrics of its own for it and says so on the server's page.
    #   none   — inventory only.
    --metrics) metrics="$2"; shift 2 ;;
    --metrics-queue) queue="$2"; shift 2 ;;
    --scrape) scrapes="$scrapes $2"; shift 2 ;;
    -h|--help) sed -n '2,28p' "$SELF"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "root is required" >&2; exit 1; }

# ---------------------------------------------------------------------------------------------------
# Removal. One list of what CMD puts on a server, in cleanup.sh, whichever way it is asked for: the agent, its
# metrics and sensor exporters, the private link, the terminal's key, the Proxmox token, the accounts. CMD keeps
# the server in its list until somebody revokes it there: deleting files here cannot un-tell the hub.
# ---------------------------------------------------------------------------------------------------
if [ -n "$uninstall" ]; then
  [ -f ./cleanup.sh ] || { echo "cleanup.sh is not beside this script — run 'cmd-agent-update' first, or take it from the CMD host (agent/cleanup.sh)" >&2; exit 1; }
  exec bash ./cleanup.sh --yes
fi

# ---------------------------------------------------------------------------------------------------
# An update. Nobody retypes what they answered at install time, so it is read back from the server: the hub
# this server really talks to (the bootstrap offers the hub's public name, which need not be the address
# used here, and a "different" hub would ask for a new enrolment), whether its certificate is checked, and
# whether metrics were wanted at all. Nothing is asked and nothing new is opened.
# ---------------------------------------------------------------------------------------------------
if [ -n "$update" ]; then
  if [ -e /usr/bin/cmd-agent ]; then
    echo "this agent came from a package — update it the same way: ${hub:-https://<hub>}/install/cmd-agent-amd64.deb (or the .rpm)" >&2
    exit 1
  fi
  [ -s /var/lib/cmd-agent/token ] || { echo "this server is not enrolled, so there is nothing to update — install it with --token" >&2; exit 1; }
  was="$(sed -n 's/^CMD_HUB_URL=//p' /etc/default/cmd-agent 2>/dev/null | tail -1)"
  [ -n "$was" ] && hub="$was"
  [ "$(sed -n 's/^CMD_AGENT_INSECURE=//p' /etc/default/cmd-agent 2>/dev/null | tail -1)" = "1" ] && insecure="1"
  [ -e /etc/systemd/system/cmd-vmagent.service ] || metrics="none"
  terminal="${terminal:-0}"
fi

[ -n "$hub" ] || { echo "--hub is required" >&2; exit 1; }
while [ "${hub%/}" != "$hub" ]; do hub="${hub%/}"; done   # a trailing slash is not a different hub
case "$metrics" in
  push|scrape|none) ;;
  *) echo "--metrics takes push, scrape or none (got '$metrics')" >&2; exit 1 ;;
esac

binary="$(ls -1 dist/cmd-agent-*-linux-"$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" 2>/dev/null | tail -1 || true)"
[ -n "$binary" ] || { echo "no binary for this architecture in dist/ — run ./build.sh first" >&2; exit 1; }

install -m 755 "$binary" /usr/local/bin/cmd-agent
install -d -m 700 /var/lib/cmd-agent
detail "installed /usr/local/bin/cmd-agent ($(/usr/local/bin/cmd-agent version))"

# A copy of what this install was made from, in one known place. The one-command install runs from a
# temporary folder that is gone a second later, and a folder copied by hand lands wherever that person
# happened to be — so later on there is nothing to re-run, and a second install is done blind. /opt is
# where software that belongs to no package manager lives.
KEEP=/opt/cmd-agent
if [ "$PWD" != "$KEEP" ]; then
  install -d -m 755 "$KEEP" "$KEEP/dist"
  install -m 755 "$SELF" "$KEEP/install.sh"
  for f in cmd-agent.service cmd-agent.timer cmd-agent-disks.service cmd-agent-disks.timer cmd-agent-power.service cmd-agent-power.timer \
           cmd-vmagent.service vmagent-scrape.yml README.md setup-terminal.sh \
           install-node-exporter.sh install-hw-exporters.sh update.sh \
           cmd-agent-update.service cmd-agent-update.timer cmd-agent-update.path cmd-agent-sources.service cleanup.sh setup-proxmox.sh; do
    [ -e "$f" ] && install -m 644 "$f" "$KEEP/$f"
  done
  install -m 755 "$binary" "$KEEP/dist/$(basename "$binary")"
  for v in dist/vmagent-*-linux-"$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')"; do
    [ -e "$v" ] && install -m 755 "$v" "$KEEP/dist/$(basename "$v")"
  done
  detail "kept a copy in $KEEP (re-install or ./install.sh --uninstall from there)"
fi

conf=/etc/default/cmd-agent
# What this server was told before. A hub that has changed is the whole reason re-installing used to need
# --force: the file stayed, the agent kept reporting to the old address, and nothing said so.
old_hub=""
[ -e "$conf" ] && old_hub="$(sed -n 's/^CMD_HUB_URL=//p' "$conf" | head -1)"
hub_changed=""
[ -n "$old_hub" ] && [ "$old_hub" != "$hub" ] && hub_changed="1"

if [ -e "$conf" ] && [ -n "$hub_changed" ] && [ -z "$force" ]; then
  # one line changes, everything an admin may have edited (interval, device, extra settings) stays
  sed -i "s|^CMD_HUB_URL=.*|CMD_HUB_URL=${hub}|" "$conf"
  echo "hub changed: $old_hub → $hub (rewrote CMD_HUB_URL in $conf, left the rest alone)"
fi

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
  detail "wrote $conf"
elif [ -z "$hub_changed" ]; then
  detail "$conf already exists — left alone (--force overwrites it)"
fi

# The private link setting is kept in the settings file, so the binary reads the same answer at a
# re-enrolment later, with or without this installer. Given here, it is written; not given, the file's
# own answer stands, and with no answer anywhere the tunnel is taken when the hub offers one.
if [ -n "$vpn" ]; then
  case "$vpn" in 0|no|off|false) vpn="0" ;; *) vpn="1" ;; esac
  if grep -q "^CMD_AGENT_VPN=" "$conf" 2>/dev/null; then
    sed -i "s|^CMD_AGENT_VPN=.*|CMD_AGENT_VPN=${vpn}|" "$conf"
  else
    printf '# 0 — stay out of the hub private link (WireGuard), even when the hub offers this server a place in it\nCMD_AGENT_VPN=%s\n' "$vpn" >> "$conf"
  fi
else
  case "$(sed -n 's/^CMD_AGENT_VPN=//p' "$conf" 2>/dev/null | tail -1)" in 0|no|off|false) vpn="0" ;; *) vpn="1" ;; esac
fi

# The exporters are remembered the same way: declined once, they stay declined through every update.
remember() { # KEY VALUE — prints the answer that counts: the one given now, else the file's, else 1
  if [ -n "$2" ]; then
    if grep -q "^$1=" "$conf" 2>/dev/null; then sed -i "s|^$1=.*|$1=$2|" "$conf"
    elif [ "$2" = "0" ]; then printf '# 0 — CMD does not install these exporters here\n%s=0\n' "$1" >> "$conf"; fi
    echo "$2"
  else
    local kept; kept="$(sed -n "s/^$1=//p" "$conf" 2>/dev/null | tail -1)"
    echo "${kept:-1}"
  fi
}
nodeexp="$(remember CMD_NODE_EXPORTER "$nodeexp")"
hwexp="$(remember CMD_HW_EXPORTERS "$hwexp")"

# ---------------------------------------------------------------------------------------------------
# Enrolment. A token already on disk is not by itself a reason to do nothing: it may belong to another
# hub, or to a server that was revoked or deleted there, and then the agent talks to a hub that answers
# 401 for ever while the installer reports success. So the token is tried, and only a token that actually
# works is kept. Nothing here needs --force any more.
# ---------------------------------------------------------------------------------------------------
enrol_now() {
  [ -n "$token" ] || {
    echo "this server needs enrolling again, but no --token was given" >&2
    echo "  get an invitation in CMD (Settings → Agents) and run: cmd-agent enrol --hub $hub --token cmd-enrol-…" >&2
    return 1
  }
  rm -f /var/lib/cmd-agent/client.crt /var/lib/cmd-agent/client.key   # the old identity is for the old hub
  /usr/local/bin/cmd-agent enrol --token "$token"
}

if [ ! -s /var/lib/cmd-agent/token ]; then
  if [ -n "$token" ]; then
    enrol_now
  else
    echo "no --token given, so the server is not enrolled yet; enrol it with:" >&2
    echo "  cmd-agent enrol --hub $hub --token cmd-enrol-…" >&2
  fi
elif [ -n "$force" ] || [ -n "$hub_changed" ]; then
  echo "enrolling again: ${hub_changed:+the hub is a different one}${force:+--force was given}"
  enrol_now
elif /usr/local/bin/cmd-agent once >/dev/null 2>&1; then
  detail "this server is already enrolled and the hub knows it — token left alone"
elif [ -n "$token" ]; then
  echo "the hub does not accept this server's token any more — enrolling again"
  enrol_now
else
  echo "this server has a token, but the hub does not accept it (revoked, or it belongs to another hub)" >&2
  echo "  re-run with --token cmd-enrol-… to enrol it again, or ./install.sh --uninstall to clear it" >&2
fi

if [ -s /var/lib/cmd-agent/token ]; then
  # The hub's address may be one that exists only inside the tunnel, which is brought up further down: then the
  # first snapshot goes from there, not an hour later by the timer.
  if [ "$vpn" = "1" ] && [ -s "${CMD_AGENT_WG_DIR:-/etc/wireguard}/cmd0.conf" ] && ! ip link show cmd0 >/dev/null 2>&1; then unsent="1"
  elif /usr/local/bin/cmd-agent once; then detail "first snapshot sent"; else unsent="1"; fi
fi

# a re-enrol gives the server a NEW token; vmagent reads the file once at start, so it has to be told
if command -v systemctl >/dev/null && systemctl is-enabled cmd-vmagent >/dev/null 2>&1; then
  systemctl try-restart cmd-vmagent && detail "cmd-vmagent restarted with the current token"
fi

if command -v systemctl >/dev/null; then
  install -m 644 cmd-agent.service cmd-agent.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl -q enable --now cmd-agent.timer
  detail "timer enabled: $(systemctl is-active cmd-agent.timer)"
  # the disks, those behind a RAID controller too: read often, because a temperature an hour old is not one
  if [ -f cmd-agent-disks.timer ]; then
    install -m 644 cmd-agent-disks.service cmd-agent-disks.timer /etc/systemd/system/
    systemctl daemon-reload
    systemctl -q enable --now cmd-agent-disks.timer
  fi
  # Updating is a command here from now on; doing it by itself is a separate yes (update.sh says why)
  if [ -f update.sh ]; then
    install -m 755 update.sh /usr/local/bin/cmd-agent-update
    install -m 644 cmd-agent-update.service cmd-agent-update.timer /etc/systemd/system/
    [ ! -f cmd-agent-update.path ] || install -m 644 cmd-agent-update.path /etc/systemd/system/
    systemctl daemon-reload
    [ ! -f cmd-agent-update.path ] || systemctl -q enable --now cmd-agent-update.path
    case "$autoupdate" in
      1) /usr/local/bin/cmd-agent-update --auto on ;;
      0) /usr/local/bin/cmd-agent-update --auto off ;;
    esac
  fi
else
  echo "no systemd here — run 'cmd-agent once' from cron, or 'cmd-agent run' as a service"
fi

# ---------------------------------------------------------------------------------------------------
# The private link. When the hub has a WireGuard endpoint, enrolling left its place in the tunnel in
# /etc/wireguard/cmd0.conf — and the agent can only bring that up if wg-quick is already here, which on a
# fresh server it never was: the tunnel stayed a file, and the line saying so scrolled past. So the
# installer finishes the job: wireguard-tools from the distribution's own repository, cmd0 up, and on at
# boot. A configuration file is the hub's offer, so nothing is installed on a server the hub offered
# nothing; --no-vpn turns the offer down. This also runs on a re-install, which is how a server enrolled
# before this existed gets its tunnel up.
# ---------------------------------------------------------------------------------------------------
wg_conf="${CMD_AGENT_WG_DIR:-/etc/wireguard}/cmd0.conf"
if [ "$vpn" = "1" ] && [ -s "$wg_conf" ]; then
  if ! command -v wg-quick >/dev/null; then
    echo "private link: the hub gave this server a place in its tunnel — installing wireguard-tools"
    if command -v apt-get >/dev/null; then
      DEBIAN_FRONTEND=noninteractive apt-get install -y -q wireguard-tools >/dev/null 2>&1 \
        || { apt-get update -q >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -q wireguard-tools >/dev/null 2>&1; } || true
    elif command -v dnf >/dev/null; then dnf install -y -q wireguard-tools >/dev/null 2>&1 || true
    elif command -v yum >/dev/null; then yum install -y -q wireguard-tools >/dev/null 2>&1 || true
    elif command -v zypper >/dev/null; then zypper --non-interactive -q install wireguard-tools >/dev/null 2>&1 || true
    elif command -v pacman >/dev/null; then pacman -S --needed --noconfirm wireguard-tools >/dev/null 2>&1 || true
    elif command -v apk >/dev/null; then apk add -q wireguard-tools >/dev/null 2>&1 || true
    fi
  fi
  if ! command -v wg-quick >/dev/null; then
    echo "  note: wireguard-tools could not be installed here — the agent reports over its usual address;" >&2
    echo "        install it by hand, then: wg-quick up cmd0 && systemctl enable wg-quick@cmd0" >&2
  else
    if ip link show cmd0 >/dev/null 2>&1; then
      detail "private link: cmd0 is up"
    elif out="$(wg-quick up cmd0 2>&1)"; then
      detail "private link: cmd0 is up"
    else
      echo "  note: cmd0 could not be brought up — the agent reports over its usual address:" >&2
      printf '%s\n' "$out" | tail -3 | sed 's/^/        /' >&2
    fi
    if command -v systemctl >/dev/null; then
      systemctl enable wg-quick@cmd0 >/dev/null 2>&1 && detail "private link: on at boot (wg-quick@cmd0)" \
        || echo "  note: cmd0 will not come back by itself after a reboot (systemctl enable wg-quick@cmd0)" >&2
    fi
  fi
elif [ "$vpn" = "0" ] && [ -s "$wg_conf" ]; then
  echo "private link: turned off here (CMD_AGENT_VPN=0), $wg_conf is left as it is — ./install.sh --uninstall removes it"
fi
# Installed through a port forwarded over SSH (a server that reaches the hub no other way): that address is gone with
# the SSH session, so from here on the hub is its address inside the tunnel.
case "$hub" in
  http://127.0.0.1*|http://localhost*)
    inside="$(sed -n 's/^AllowedIPs *= *\([0-9.]*\).*/\1/p' "$wg_conf" 2>/dev/null | head -1)"
    port="$(printf '%s' "$hub" | sed -n 's|^http://[^:/]*:\([0-9]*\).*|\1|p')"
    if [ -n "$inside" ] && ip link show cmd0 >/dev/null 2>&1 \
       && curl -fsS -m 15 -o /dev/null "http://$inside:${port:-80}/install" 2>/dev/null; then
      hub="http://$inside:${port:-80}"
      sed -i "s|^CMD_HUB_URL=.*|CMD_HUB_URL=$hub|" "$conf"
      echo "the hub is reached through the private link from now on: $hub"
    fi ;;
esac
if [ -n "$unsent" ] && ip link show cmd0 >/dev/null 2>&1; then
  if /usr/local/bin/cmd-agent once; then detail "first snapshot sent — through the private link"; fi
fi

# ---------------------------------------------------------------------------------------------------
# Sources, on a collector: the Proxmox hosts and switches an administrator lists on the site's page in CMD are read
# from here (agent/sources.go). The hub decides what a collector is, so it is asked — after the private link is up,
# because it may be reachable only there. A service that already runs is not taken away because the hub was silent
# for a moment; one the hub has just said no to is.
# ---------------------------------------------------------------------------------------------------
if [ -s /var/lib/cmd-agent/token ] && [ -f cmd-agent-sources.service ]; then
  had=""
  command -v systemctl >/dev/null && systemctl is-enabled cmd-agent-sources >/dev/null 2>&1 && had="1"
  # One missed answer must not leave a collector that reads nothing and says nothing about it: asked again.
  reads=""; unasked=""
  for try in 1 2 3 4 5; do
    if why="$(/usr/local/bin/cmd-agent sources --check 2>&1)"; then reads="1"; break; fi
    case "$why" in *"not a collector"*|*"CMD_AGENT_SOURCES=off"*|*"certificate is required"*) break ;; esac
    [ "$try" = 5 ] || sleep 3
  done
  case "$why" in
    *"not a collector"*|*"CMD_AGENT_SOURCES=off"*)
      if [ -n "$had" ]; then
        systemctl disable --now cmd-agent-sources >/dev/null 2>&1 || true
        echo "sources: this machine reads none any more — cmd-agent-sources is off"
      fi ;;
    # a hub opened over plain HTTP gives out no certificates, and without one no source is handed over: an answer, not a silence
    *"certificate is required"*)
      echo "  note: this hub issues no certificates, so no server here can be a collector (Settings → System → HTTPS); an ordinary server needs none" ;;
    *)
      if ! command -v systemctl >/dev/null; then
        [ -z "$reads" ] || echo "sources: no systemd here — 'cmd-agent run' reads them too, or run 'cmd-agent sources' as a service"
      elif [ -n "$reads$had" ]; then
        install -m 644 cmd-agent-sources.service /etc/systemd/system/
        systemctl daemon-reload
        systemctl enable cmd-agent-sources >/dev/null 2>&1 || true
        # a running one is the old program: it has to be told
        systemctl restart cmd-agent-sources || true
        echo "sources: this collector reads what Settings → Sources lists — cmd-agent-sources is $(systemctl is-active cmd-agent-sources)"
      else
        unasked="1"
        echo "  note: the hub could not be asked whether this is a collector: $(printf '%s' "$why" | tail -1)" >&2
      fi ;;
  esac
fi

# ---------------------------------------------------------------------------------------------------
# Power, if this machine's own administrator asked for it. Two things happen and both are needed: the
# setting goes into /etc/default/cmd-agent (without it the agent refuses the task and says so), and the
# second timer is enabled. The hub still has to have granted this agent power, so nothing here is enough
# on its own — which is the point.
# ---------------------------------------------------------------------------------------------------
if [ -n "$power" ]; then
  if grep -q "^CMD_AGENT_POWER=" "$conf" 2>/dev/null; then
    sed -i 's|^CMD_AGENT_POWER=.*|CMD_AGENT_POWER=on|' "$conf"
  else
    printf '\n# This machine allows CMD to switch the iron it collects off and on (agent/power.go).\n# The hub must also have granted this agent power; remove this line to take the permission back.\nCMD_AGENT_POWER=on\n' >> "$conf"
  fi
  echo "power allowed on this machine: CMD_AGENT_POWER=on in $conf"
  if command -v systemctl >/dev/null; then
    install -m 644 cmd-agent-power.service cmd-agent-power.timer /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now cmd-agent-power.timer
    echo "power timer enabled: $(systemctl is-active cmd-agent-power.timer)"
  else
    echo "no systemd here — run 'cmd-agent power' from cron every half minute, or 'cmd-agent run' as a service"
  fi
fi

# ---------------------------------------------------------------------------------------------------
# Metrics: vmagent next to the agent. Not our code — vmagent already does the on-disk queue, the
# retries and the relabelling, and CMD's own VictoriaMetrics is the receiver. The agent's token is
# what authorises the push, so revoking the server in CMD stops its metrics too.
# ---------------------------------------------------------------------------------------------------
vmbin="$(ls -1 dist/vmagent-*-linux-"$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" 2>/dev/null | tail -1 || true)"

if [ "$metrics" = "none" ]; then
  echo "metrics: skipped — this server reports its inventory only"
elif [ "$metrics" = "scrape" ]; then
  # Somebody else's Prometheus does the scraping. Nothing is installed and nothing is pushed; what matters
  # is that the admin knows what to point it at, and that CMD will show no graphs for this server until the
  # site's own Prometheus is wired into the hub.
  echo "metrics: nothing installed here — this site's own Prometheus scrapes this server"
  echo "  point it at: 127.0.0.1:9100 (node_exporter)${scrapes:+ and$scrapes}"
  echo "  CMD shows no graphs for this server until that Prometheus remote-writes into the hub" 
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
  # the same for the client certificate when there is one: vmagent must present it on the agents' listener,
  # and it reads the key through that same group rather than getting a copy of its own
  for f in /var/lib/cmd-agent/client.key /var/lib/cmd-agent/client.crt /var/lib/cmd-agent/hub-ca.crt; do
    [ -s "$f" ] || continue
    chgrp cmd-agent "$f"
    case "$f" in *.key) chmod 640 "$f" ;; *) chmod 644 "$f" ;; esac
  done

  vmnew=""; cmp -s "$vmbin" /usr/local/bin/vmagent || vmnew="1"
  install -m 755 "$vmbin" /usr/local/bin/vmagent
  detail "installed /usr/local/bin/vmagent ($(/usr/local/bin/vmagent -version 2>&1 | head -1))"

  install -d -m 700 -o cmd-vmagent -g cmd-vmagent /var/lib/cmd-vmagent /var/lib/cmd-vmagent/queue
  install -d -m 755 /etc/cmd-vmagent
  if [ ! -e /etc/cmd-vmagent/scrape.yml ] || [ -n "$force" ]; then
    install -m 644 vmagent-scrape.yml /etc/cmd-vmagent/scrape.yml
    for t in $scrapes; do
      printf '\n  - job_name: %s\n    static_configs:\n      - targets: [%s]\n' \
        "extra-${t%%:*}-${t##*:}" "'$t'" >> /etc/cmd-vmagent/scrape.yml
    done
    detail "wrote /etc/cmd-vmagent/scrape.yml"
  elif grep -qx '  scrape_interval: 30s' /etc/cmd-vmagent/scrape.yml && grep -qx '  scrape_timeout: 10s' /etc/cmd-vmagent/scrape.yml; then
    # Every 5 seconds since agent 0.5.0. Only the two lines this installer itself used to write are changed: an
    # interval somebody chose, and every target, stay as they are.
    sed -i 's/^  scrape_interval: 30s$/  scrape_interval: 5s/; s/^  scrape_timeout: 10s$/  scrape_timeout: 5s/' /etc/cmd-vmagent/scrape.yml
    vmpace=1
    detail "/etc/cmd-vmagent/scrape.yml: metrics are read every 5 seconds now"
  else
    detail "/etc/cmd-vmagent/scrape.yml already exists — left alone (--force overwrites it)"
  fi

  mconf=/etc/default/cmd-vmagent
  extra=""
  [ -n "$insecure" ] && extra="-remoteWrite.tlsInsecureSkipVerify=true"

  # Where the metrics go, and with what. A server that got a client certificate pushes to the agents' own
  # listener and presents the certificate there: on the browser port such an agent is refused, because the
  # hub expects both factors from it. No certificate — everything stays exactly as it was.
  murl="${hub}/api/agent/metrics"
  if [ -s /var/lib/cmd-agent/client.crt ] && [ -s /var/lib/cmd-agent/hub-mtls-url ]; then
    murl="$(cat /var/lib/cmd-agent/hub-mtls-url)/api/agent/metrics"
    extra="$extra -remoteWrite.tlsCertFile=/var/lib/cmd-agent/client.crt -remoteWrite.tlsKeyFile=/var/lib/cmd-agent/client.key -remoteWrite.tlsCAFile=/var/lib/cmd-agent/hub-ca.crt"
    extra="${extra# }"
  fi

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
    detail "wrote $mconf"
  else
    # These two lines are the hub's business, not the admin's, and getting them wrong means no metrics at
    # all — so they are brought up to date even in a file that is otherwise left alone, and it is said out
    # loud. Everything else in the file stays as the admin left it.
    umask 077
    tmp="$(mktemp)"
    grep -v -E '^(CMD_METRICS_URL|CMD_METRICS_EXTRA)=' "$mconf" > "$tmp"
    printf 'CMD_METRICS_URL=%s\nCMD_METRICS_EXTRA=%s\n' "$murl" "$extra" >> "$tmp"
    if cmp -s "$tmp" "$mconf"; then
      rm -f "$tmp"
      detail "$mconf already matches — left alone"
    else
      cat "$tmp" > "$mconf"
      rm -f "$tmp"
      vmnew="1"
      echo "$mconf: metrics address and TLS flags brought up to date (the rest left alone)"
    fi
  fi

  cmp -s cmd-vmagent.service /etc/systemd/system/cmd-vmagent.service || vmnew="1"
  install -m 644 cmd-vmagent.service /etc/systemd/system/
  systemctl daemon-reload
  systemctl -q enable --now cmd-vmagent
  # enable --now leaves a running one alone, and it would go on being the old program with the old flags
  [ -n "$vmnew${vmpace:-}" ] && systemctl restart cmd-vmagent
  sleep 2
  detail "metrics: cmd-vmagent is $(systemctl is-active cmd-vmagent)"
  # And the exporter vmagent reads, without which all of the above carries nothing. It was a sentence of
  # output asking the admin to go and install something — the kind of step that never gets done, and the
  # reason a server would sit in CMD with its iron and no graphs.
  if ! curl -fsS -m 3 -o /dev/null http://127.0.0.1:9100/metrics 2>/dev/null; then
    # run through bash rather than as a program: the file arrives here by tar, by pct push and by the
    # hub's own bootstrap, and not all of those keep the executable bit
    if [ "$nodeexp" = "1" ] && [ -f ./install-node-exporter.sh ]; then
      CMD_QUIET="${verbose:-quiet}" bash ./install-node-exporter.sh || echo "  note: node_exporter was not installed — the graphs stay empty until something answers on 127.0.0.1:9100"
    else
      echo "  note: nothing answers on 127.0.0.1:9100 — install node_exporter (./install-node-exporter.sh) and the metrics start flowing by themselves"
    fi
  fi
  # The sensors of the iron. A failure here is a note, never the end of the enrolment: the agent and the
  # machine's own metrics are already working, and this part can be run again on its own later.
  if [ "$hwexp" = "1" ] && [ -f ./install-hw-exporters.sh ]; then
    CMD_QUIET="${verbose:-quiet}" bash ./install-hw-exporters.sh || echo "  note: the sensor exporters are not all running — see above; ./install-hw-exporters.sh can be run again on its own"
  fi
fi

# ---------------------------------------------------------------------------------------------------
# Proxmox. On a Proxmox host the guests are connected as part of the install: the command is installed and
# run, unless --no-proxmox says not to. Its way in is the tunnel, so a host enrolled without it is told how.
# ---------------------------------------------------------------------------------------------------
if [ -d /etc/pve ] && [ -f ./setup-proxmox.sh ]; then
  install -m 755 ./setup-proxmox.sh /usr/local/bin/cmd-agent-setup-proxmox
  if [ "$proxmox" = "0" ]; then
    :
  elif ! ip link show cmd0 >/dev/null 2>&1; then
    echo "this is a Proxmox host, but without the private link CMD cannot reach its guests: enrol it with the tunnel, then run cmd-agent-setup-proxmox"
  elif [ -n "$proxmox" ] || [ ! -s /var/lib/cmd-agent/pve-platform.json ]; then
    /usr/local/bin/cmd-agent-setup-proxmox --yes ${verbose:+--verbose} || echo "  note: Proxmox was not connected — run cmd-agent-setup-proxmox later"
  fi
fi

# ---------------------------------------------------------------------------------------------------
# The web terminal. The terminal is SSH from the hub, and nothing used to make that possible: a laptop or a
# desktop has no SSH server, and no server had the terminal's key. The command that does both is always
# installed; it runs now when --terminal was passed or the person at the terminal says yes, and the default
# answer is no — an SSH server is a door, and opening one is the owner's decision (setup-terminal.sh).
# ---------------------------------------------------------------------------------------------------
if [ -f ./setup-terminal.sh ]; then
  install -m 755 ./setup-terminal.sh /usr/local/bin/cmd-agent-setup-terminal
  if [ "$terminal" = "1" ]; then
    /usr/local/bin/cmd-agent-setup-terminal --yes || echo "  note: the terminal was not let in — run cmd-agent-setup-terminal later"
  elif [ "$terminal" != "0" ] && [ -t 0 ] && ! grep -qs ' cmd-terminal$' /root/.ssh/authorized_keys; then
    echo
    /usr/local/bin/cmd-agent-setup-terminal || echo "  note: the terminal was not let in — run cmd-agent-setup-terminal later"
  elif [ "$terminal" != "0" ] && ! grep -qs ' cmd-terminal$' /root/.ssh/authorized_keys; then
    echo "to open this server in CMD's web terminal: run cmd-agent-setup-terminal (it installs an SSH server if needed and asks first)"
  fi
fi

# ---------------------------------------------------------------------------------------------------
# Which set of files this server now runs, as the hub names it. Written last: an install that stopped
# halfway must still look like one that needs doing. The agent reports it, and that is how CMD knows which
# servers are behind. A folder copied by hand has no such file, and then the version alone is compared.
# ---------------------------------------------------------------------------------------------------
if [ -s ./revision ] && [ -d /var/lib/cmd-agent ]; then
  install -m 644 ./revision /var/lib/cmd-agent/revision
  if [ -s /var/lib/cmd-agent/token ]; then /usr/local/bin/cmd-agent once >/dev/null 2>&1 || true; fi
else
  rm -f /var/lib/cmd-agent/revision
fi
[ -z "$update" ] || echo "updated: cmd-agent $(/usr/local/bin/cmd-agent version)"

# The last lines are the ones that get read: is it in CMD, what runs here, what to do next.
if [ -z "$update" ]; then
  running=""
  for u in cmd-agent.timer cmd-vmagent.service cmd-agent-sources.service cmd-agent-power.timer cmd-ipmi-exporter.service cmd-smartctl-exporter.service wg-quick@cmd0.service; do
    command -v systemctl >/dev/null && systemctl is-active --quiet "$u" 2>/dev/null && running="$running ${u%.*}"
  done
  echo
  if [ -s /var/lib/cmd-agent/last-snapshot.json ] && [ -n "${unasked:-}" ]; then
    echo "NOT FINISHED — $(uname -n) is in CMD, but the hub did not answer whether it is a collector. If it is one, run again:"
    echo "  /opt/cmd-agent/install.sh --update"
  elif [ -s /var/lib/cmd-agent/last-snapshot.json ]; then
    echo "DONE — $(uname -n) is in CMD: $hub"
    case " $running " in *" cmd-agent-sources "*) echo "  next     : in CMD, Settings → Sources: add the Proxmox hosts, switches and iDRACs it should read" ;;
      # most people who put the agent in a container wanted the server under it
      *) case "$(systemd-detect-virt 2>/dev/null || true)" in ""|none) ;; *)
           echo "  note     : a virtual machine or container shows only itself. To read the Proxmox under it, make it a collector (Settings → Agents)" ;; esac ;;
    esac
  else
    echo "NOT FINISHED — the hub has not received anything from this server yet; the reason is above"
  fi
  echo "  running  :${running:- nothing}"
  echo "  update   : /usr/local/bin/cmd-agent-update"
  echo "  remove   : /opt/cmd-agent/install.sh --uninstall"
fi
