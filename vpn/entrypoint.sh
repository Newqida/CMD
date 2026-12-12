#!/usr/bin/env bash
# Brings up wg0 from /etc/wireguard/wg0.conf and keeps it up. The configuration is written on the host by
# scripts/vpn.sh — this container never generates keys, so that nothing secret depends on an image tag.
set -euo pipefail

conf=/etc/wireguard/wg0.conf
[[ -f "$conf" ]] || { echo "no $conf — run scripts/vpn.sh init on the host first" >&2; exit 1; }
[[ -e /dev/net/tun ]] || {
  echo "/dev/net/tun is missing. On a Proxmox LXC container add to its config:" >&2
  echo "  lxc.cgroup2.devices.allow: c 10:200 rwm" >&2
  echo "  lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file" >&2
  exit 1
}

# Peers must not reach each other: each one is allowed its own address and nothing more, and forwarding
# stays off, so the only thing on the other end of the tunnel is CMD itself.
sysctl -w net.ipv4.ip_forward=0 >/dev/null 2>&1 || true

wg-quick up wg0
echo "wg0 is up:"; wg show wg0

term() { echo "stopping wg0"; wg-quick down wg0 || true; exit 0; }
trap term TERM INT

# Re-read the configuration when it changes on disk: adding a peer must not need a restart, because a
# restart drops every tunnel that is working.
last="$(md5sum "$conf" | cut -d' ' -f1)"
while sleep 15; do
  now="$(md5sum "$conf" | cut -d' ' -f1)"
  if [[ "$now" != "$last" ]]; then
    wg syncconf wg0 <(wg-quick strip wg0) && echo "wg0: configuration reloaded" || echo "wg0: the new configuration was refused — the running one stays" >&2
    last="$now"
  fi
done
