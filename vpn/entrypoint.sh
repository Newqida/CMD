#!/usr/bin/env bash
# Brings up wg0 and keeps it in step with what the hub believes.
#
# The configuration is three files, because three different things write them: wg0.base.conf is the hub's
# own end, made by scripts/vpn.sh and holding the private key; manual.conf is peers added by hand;
# peers/peers.conf is peers the hub issued at enrolment. This container reads all three, brings up the
# sum, and re-reads them when any changes — adding a peer must not drop the tunnels that are working.
#
# Nothing here generates a key, and nothing here writes those files.
set -euo pipefail

DIR=/etc/wireguard
BASE="$DIR/wg0.base.conf"
MANUAL="$DIR/manual.conf"
ISSUED="$DIR/peers/peers.conf"
CONF="$DIR/wg0.conf"

[[ -f "$BASE" ]] || { echo "no $BASE — run scripts/vpn.sh init on the host first" >&2; exit 1; }
[[ -e /dev/net/tun ]] || {
  echo "/dev/net/tun is missing. On a Proxmox LXC container add to its config:" >&2
  echo "  lxc.cgroup2.devices.allow: c 10:200 rwm" >&2
  echo "  lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file" >&2
  exit 1
}

build() {
  umask 077
  cat "$BASE" > "$CONF"
  [[ -f "$MANUAL" ]] && cat "$MANUAL" >> "$CONF"
  [[ -f "$ISSUED" ]] && cat "$ISSUED" >> "$CONF"
  return 0
}

# A file that cannot be read must not take the tunnel down with it. Under set -euo pipefail an
# unreadable peers.conf made cat fail, the assignment fail, and the container exit 1 — one second after
# printing "wg0 is up", with nothing said about why. The tunnel that is already running is worth more
# than the reload, so this answers with what it could read and the watcher complains about the rest.
fingerprint() { cat "$BASE" "$MANUAL" "$ISSUED" 2>/dev/null | md5sum | cut -d' ' -f1 || true; }

readable() { [[ -r "$1" ]]; }
warn_unreadable() {
  local f="$1" what="$2"
  readable "$f" && return 0
  [[ -e "$f" ]] || return 0   # not there yet is normal: the hub writes it when the first agent enrols
  echo "wg0: cannot read $f ($what) — it is there but not readable by this container (root, no capabilities)." >&2
  echo "     Peers in it are NOT up. On the host: chmod 644 $f and 755 its folder." >&2
}

# Peers must not reach each other: each is allowed its own address and nothing more, and forwarding stays
# off, so the only thing on the other end of the tunnel is CMD itself.
sysctl -w net.ipv4.ip_forward=0 >/dev/null 2>&1 || true

warn_unreadable "$ISSUED" "peers the hub issued at enrolment"
warn_unreadable "$MANUAL" "peers added by hand"
build
wg-quick up wg0
echo "wg0 is up:"; wg show wg0

term() { echo "stopping wg0"; wg-quick down wg0 || true; exit 0; }
trap term TERM INT

last="$(fingerprint)"
while sleep 15; do
  now="$(fingerprint)"
  [[ "$now" == "$last" ]] && continue
  build
  if wg syncconf wg0 <(wg-quick strip wg0); then
    echo "wg0: reloaded — $(wg show wg0 peers | wc -l) peer(s)"
  else
    echo "wg0: the new configuration was refused — the running one stays" >&2
  fi
  last="$now"
done
