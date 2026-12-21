#!/usr/bin/env bash
# Command Center — a container of its own on a Proxmox host.
#
#   bash scripts/proxmox/create-ct.sh        (on the Proxmox host, as root)
#
# Makes a Debian 13 LXC container, puts CMD inside it and prints the address, the login and the password.
# Proxmox does not support Docker on the host and a hypervisor is the last place to collect services, so
# this is the road CMD takes on Proxmox; installing on the host itself is install.sh --native, by hand.
#
# What it decides, and how to decide instead — every one of these can be given beforehand, and then it
# asks nothing at all:
#   CMD_CT_ID         the VMID                                 (the next free one)
#   CMD_CT_HOSTNAME   the container's name                     (cmd)
#   CMD_CT_CORES      cores                                    (2)
#   CMD_CT_MEMORY     memory, MB                               (4096 — the application is built inside)
#   CMD_CT_DISK       disk, GB                                 (24 with Docker, 20 without)
#   CMD_CT_STORAGE    storage for the disk                     (local-lvm, or the first that takes one)
#   CMD_CT_BRIDGE     network bridge                           (vmbr0)
#   CMD_CT_IP         address, CIDR with a gateway or dhcp     (dhcp)
#   CMD_NATIVE=1      systemd services inside instead of Docker
#   CMD_PVE_TOKEN=0   do not create a read-only token for CMD to read this Proxmox with
#   plus every answer install.sh takes (ADMIN_USERNAME, CMD_PORT … — INSTALL.md)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v pct >/dev/null || die "this runs on a Proxmox VE host (pct is not here). Inside a container or on another Linux: ./install.sh"
[[ "$(id -u)" -eq 0 ]] || die "run this as root: making a container and reading /etc/pve needs it"
[[ -f install.sh ]] || die "run this from a CMD tree: bash scripts/proxmox/create-ct.sh"

NATIVE="${CMD_NATIVE:-}"
INTERACTIVE=""; [[ -t 0 && "${CMD_NONINTERACTIVE:-}" != "1" ]] && INTERACTIVE=1

# ── What the container will be ────────────────────────────────────────────────────────────────────
say "1. The container"

# Storage that takes a container disk. local-lvm is Proxmox's own default and the usual answer; where it
# was removed, the first storage that will take a rootdir is better than a guess that fails at create.
pick_storage() {
  local want="$1" first=""
  while read -r name _ ; do
    [[ -z "$name" ]] && continue
    [[ "$name" == "$want" ]] && { echo "$want"; return; }
    [[ -z "$first" ]] && first="$name"
  done < <(pvesm status --content "$2" --enabled 2>/dev/null | awk 'NR>1 {print $1}')
  echo "$first"
}
CT_ID="${CMD_CT_ID:-$(pvesh get /cluster/nextid 2>/dev/null || echo 200)}"
CT_HOSTNAME="${CMD_CT_HOSTNAME:-cmd}"
CT_CORES="${CMD_CT_CORES:-2}"
CT_MEMORY="${CMD_CT_MEMORY:-4096}"
CT_DISK="${CMD_CT_DISK:-$([[ -n "$NATIVE" ]] && echo 20 || echo 24)}"
CT_STORAGE="${CMD_CT_STORAGE:-$(pick_storage local-lvm rootdir)}"
CT_BRIDGE="${CMD_CT_BRIDGE:-vmbr0}"
CT_IP="${CMD_CT_IP:-dhcp}"
TPL_STORAGE="${CMD_CT_TEMPLATE_STORAGE:-$(pick_storage local vztmpl)}"
[[ -n "$CT_STORAGE" ]] || die "no storage on this node takes a container disk — name one: CMD_CT_STORAGE=…"
[[ -n "$TPL_STORAGE" ]] || die "no storage on this node holds container templates — name one: CMD_CT_TEMPLATE_STORAGE=…"

show_settings() {
  note "VMID        $CT_ID"
  note "name        $CT_HOSTNAME"
  note "cores       $CT_CORES"
  note "memory      $CT_MEMORY MB"
  note "disk        $CT_DISK GB on $CT_STORAGE"
  note "network     $CT_BRIDGE, $CT_IP"
  note "inside      $([[ -n "$NATIVE" ]] && echo 'systemd services (no Docker)' || echo 'Docker, seven containers')"
}
show_settings
if [[ -n "$INTERACTIVE" ]]; then
  read -r -p "  use these settings? [Y/n] " answer || answer=""
  if [[ -n "$answer" && ! "$answer" =~ ^[YyДд] ]]; then
    ask() { local var="$1" q="$2" def="$3" val=""; read -r -p "  $q [$def]: " val || val=""; printf -v "$var" '%s' "${val:-$def}"; }
    ask CT_ID       "VMID" "$CT_ID"
    ask CT_HOSTNAME "name" "$CT_HOSTNAME"
    ask CT_CORES    "cores" "$CT_CORES"
    ask CT_MEMORY   "memory, MB" "$CT_MEMORY"
    ask CT_DISK     "disk, GB" "$CT_DISK"
    ask CT_STORAGE  "storage" "$CT_STORAGE"
    ask CT_BRIDGE   "bridge" "$CT_BRIDGE"
    ask CT_IP       "address (dhcp, or 10.0.0.50/24,gw=10.0.0.1)" "$CT_IP"
  fi
fi
pct status "$CT_ID" >/dev/null 2>&1 && die "VMID $CT_ID is taken — give another: CMD_CT_ID=…"

# ── The template ──────────────────────────────────────────────────────────────────────────────────
say "2. Debian 13 template"
TEMPLATE="$(pveam list "$TPL_STORAGE" 2>/dev/null | awk '/debian-13-standard/ {print $1}' | tail -1)"
if [[ -z "$TEMPLATE" ]]; then
  pveam update >/dev/null 2>&1 || true
  AVAILABLE="$(pveam available --section system 2>/dev/null | awk '/debian-13-standard/ {print $2}' | tail -1)"
  [[ -n "$AVAILABLE" ]] || die "no debian-13-standard template is offered — 'pveam available' says what is"
  note "downloading $AVAILABLE into $TPL_STORAGE"
  pveam download "$TPL_STORAGE" "$AVAILABLE" || die "the template could not be downloaded"
  TEMPLATE="$TPL_STORAGE:vztmpl/$AVAILABLE"
fi
note "$TEMPLATE"

# ── Making it ─────────────────────────────────────────────────────────────────────────────────────
say "3. Creating container $CT_ID"
NET="name=eth0,bridge=$CT_BRIDGE"
if [[ "$CT_IP" == "dhcp" ]]; then NET+=",ip=dhcp"; else NET+=",ip=$CT_IP"; fi
FEATURES=""
# Docker inside an unprivileged container needs nesting, and keyctl for its own key store. The services
# road needs neither, and a container that does not need a privilege does not get one.
[[ -z "$NATIVE" ]] && FEATURES="--features nesting=1,keyctl=1"
SSHKEYS=()
[[ -s /root/.ssh/authorized_keys ]] && SSHKEYS=(--ssh-public-keys /root/.ssh/authorized_keys)
pct create "$CT_ID" "$TEMPLATE" \
  --hostname "$CT_HOSTNAME" --cores "$CT_CORES" --memory "$CT_MEMORY" --swap 2048 \
  --rootfs "$CT_STORAGE:$CT_DISK" --net0 "$NET" --ostype debian --unprivileged 1 --onboot 1 \
  --description 'Command Center (github.com/Newqida/CMD)' --tags cmd \
  $FEATURES ${SSHKEYS[@]+"${SSHKEYS[@]}"} >/dev/null || die "pct create failed"
note "created"

# The tunnel to agents (WireGuard) needs the TUN device, and a container is not given one by default.
# Adding the two lines now costs nothing and means that turning the tunnel on later is a decision in CMD
# rather than a trip back to the host — INSTALL.md, "A private link to agents".
CONF="/etc/pve/lxc/$CT_ID.conf"
if ! grep -q '/dev/net/tun' "$CONF" 2>/dev/null; then
  printf 'lxc.cgroup2.devices.allow: c 10:200 rwm\nlxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file\n' >> "$CONF"
  note "/dev/net/tun passed through, for the WireGuard tunnel"
fi

pct start "$CT_ID" >/dev/null || die "the container would not start"
printf '  waiting for the network'
for _ in $(seq 1 60); do
  if pct exec "$CT_ID" -- getent hosts deb.debian.org >/dev/null 2>&1; then echo " — up"; break; fi
  printf '.'; sleep 2
done
pct exec "$CT_ID" -- getent hosts deb.debian.org >/dev/null 2>&1 \
  || die "the container has no name resolution yet — check its network ($CT_BRIDGE, $CT_IP), then: pct enter $CT_ID"

# ── A token to read this Proxmox with ─────────────────────────────────────────────────────────────
# We are standing on the hypervisor CMD is going to read, as root. A read-only token is two commands
# here and a trip through the web UI otherwise, so it is offered — named, so it can be taken away again.
say "4. Reading this Proxmox"
PVE_USER="${CMD_PVE_USER:-cmd@pve}"; PVE_TOKEN_NAME="${CMD_PVE_TOKEN_NAME:-cmd}"
WANT_TOKEN=1
[[ "${CMD_PVE_TOKEN:-}" == "0" ]] && WANT_TOKEN=""
if [[ -n "$WANT_TOKEN" && -n "$INTERACTIVE" ]]; then
  read -r -p "  let CMD read this Proxmox (creates the read-only token $PVE_USER!$PVE_TOKEN_NAME)? [Y/n] " answer || answer=""
  [[ -z "$answer" || "$answer" =~ ^[YyДд] ]] || WANT_TOKEN=""
fi
ANSWERS=(CMD_NONINTERACTIVE=1 CMD_INSTALL_DEPS=1)
for v in ADMIN_USERNAME ADMIN_PASSWORD CMD_PORT NEXTAUTH_URL PROMETHEUS_URL LOKI_URL ALERTMANAGER_URL CMD_SELF_AGENT; do
  [[ -n "${!v:-}" ]] && ANSWERS+=("$v=${!v}")
done
CA_FILE=""
if [[ -n "$WANT_TOKEN" ]]; then
  # Which address the container should call this node at. The API certificate carries the node's names and
  # not its addresses, so a name that resolves from inside the container is what makes verifying that
  # certificate possible at all; where no name resolves, the address works and verification is what is lost.
  PVE_ADDR=""; BY_NAME=""
  for cand in "$(hostname -f 2>/dev/null || true)" "$(hostname)"; do
    [[ -n "$cand" ]] || continue
    if pct exec "$CT_ID" -- getent hosts "$cand" >/dev/null 2>&1; then PVE_ADDR="$cand"; BY_NAME=1; break; fi
  done
  if [[ -z "$PVE_ADDR" ]]; then
    PVE_ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
    note "the container cannot resolve this node by name, so CMD will call it at $PVE_ADDR"
    note "the API certificate stays unverified then — it carries the node's name, not its address"
  fi
  # The token script is the one place that knows how a token is made, and it is also the thing a person
  # runs by hand on a node where CMD lives elsewhere. Its own account of what it did goes to the screen.
  TOKEN="$(bash scripts/proxmox/token.sh || true)"
  if [[ -n "$TOKEN" ]]; then
    ANSWERS+=(CMD_SOURCE=proxmox "PROXMOX_HOST=$PVE_ADDR" "PROXMOX_NODE=$(hostname)"
              "PROXMOX_TOKEN_ID=${TOKEN%%$'\t'*}" "PROXMOX_TOKEN_SECRET=${TOKEN##*$'\t'}")
    if [[ -n "$BY_NAME" && -f /etc/pve/pve-root-ca.pem ]]; then
      # The cluster CA has to be where CMD will look for it, and the tree that travels in a moment
      # deliberately leaves data/ behind — so it goes straight into the installation's own folder, which
      # install.sh is about to fill in around it.
      pct exec "$CT_ID" -- mkdir -p /opt/command-center/data/pve
      pct push "$CT_ID" /etc/pve/pve-root-ca.pem /opt/command-center/data/pve/pve-root-ca.pem
      if [[ -n "$NATIVE" ]]; then CA_FILE=/opt/command-center/data/pve/pve-root-ca.pem
      else CA_FILE=/pve/pve-root-ca.pem; fi
      ANSWERS+=("PROXMOX_CA_FILE=$CA_FILE")
      note "the cluster CA travels with it: the API certificate will be verified"
    fi
  else
    note "the token could not be created — CMD will be installed without a platform to read"
    note "add it later: Datacenter -> Permissions -> API Tokens, then PROXMOX_* in .env"
  fi
else
  note "no token: servers report themselves through the agent (Settings -> Agents)"
fi

# ── CMD inside ────────────────────────────────────────────────────────────────────────────────────
# The tree that is running travels into the container, rather than the container downloading a release of
# its own: what gets installed is then what was looked at here, and a host with no way out to the internet
# still works. Everything a site is — .env, the keys, the data — is left behind, as install.sh does too.
say "5. Installing CMD in the container"
TAR="$(mktemp /tmp/cmd-src-XXXXXX.tar)"
trap 'rm -f "$TAR"' EXIT
tar -cf "$TAR" --exclude=./.git --exclude=./node_modules --exclude=./app/node_modules \
    --exclude=./app/.next --exclude=./agent/dist --exclude=./data --exclude=./.env \
    --exclude=./site.json --exclude=./inventory.json --exclude=./docker-compose.override.yml \
    --exclude=./terminal-keys --exclude=./firewall-key --exclude=./host-shutdown-key .
pct exec "$CT_ID" -- mkdir -p /root/cmd-src
pct push "$CT_ID" "$TAR" /root/cmd-src.tar
pct exec "$CT_ID" -- tar -xf /root/cmd-src.tar -C /root/cmd-src
pct exec "$CT_ID" -- rm -f /root/cmd-src.tar
ARGS=(); [[ -n "$NATIVE" ]] && ARGS+=(--native)
note "this takes a while: the application is built inside the container"
pct exec "$CT_ID" -- env "${ANSWERS[@]}" bash /root/cmd-src/install.sh ${ARGS[@]+"${ARGS[@]}"} \
  || die "the installation inside the container did not finish. Look at it: pct enter $CT_ID, then cd /opt/command-center"

# ── Where it is ───────────────────────────────────────────────────────────────────────────────────
CT_ADDR="$(pct exec "$CT_ID" -- hostname -I 2>/dev/null | awk '{print $1}')"
PORT="$(pct exec "$CT_ID" -- sh -c 'sed -n "s/^CMD_PORT=//p" /opt/command-center/.env' 2>/dev/null | head -1)"
LOGIN="$(pct exec "$CT_ID" -- sh -c 'sed -n "s/^ADMIN_USERNAME=//p" /opt/command-center/.env' 2>/dev/null | head -1)"
PASSWORD="$(pct exec "$CT_ID" -- sh -c 'sed -n "s/^ADMIN_PASSWORD=//p" /opt/command-center/.env' 2>/dev/null | head -1)"
say "CMD is up in container $CT_ID"
URL="$(pct exec "$CT_ID" -- sh -c 'sed -n "s/^NEXTAUTH_URL=//p" /opt/command-center/.env' 2>/dev/null | tail -1)"
note "${URL:-http://${CT_ADDR:-the address of the container}:${PORT:-48000}}"
note "login $LOGIN   password ${PASSWORD:-— see /opt/command-center/.env in the container}"
note "the container: pct enter $CT_ID    CMD itself: /opt/command-center"
note "delete the ADMIN_PASSWORD line from .env after the first sign-in"
