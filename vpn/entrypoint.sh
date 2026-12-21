#!/usr/bin/env bash
# Brings up wg0, points it at CMD, and keeps it in step with what the hub believes.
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

# Where the tunnel ends: CMD's front door on the compose network, and nothing else. A peer dials the
# same ports it would use on the network outside, and these rules translate them — so the promise that
# nothing of CMD runs in this container stays true. It is a rule, not a process.
UPSTREAM="${CMD_VPN_UPSTREAM:-nginx}"
WEB_IN="${CMD_PORT:-48000}"            # what a peer dials for the site
WEB_OUT="${CMD_VPN_UPSTREAM_WEB:-80}"  # where nginx actually listens for it
HTTPS_IN="${CMD_HTTPS_PORT:-48443}"     # the site over HTTPS, where the plain port sends people
HTTPS_OUT="${CMD_VPN_UPSTREAM_HTTPS:-443}"
AGENT_IN="${CMD_AGENT_PORT:-48100}"    # what an agent dials; client certificates are checked there
AGENT_OUT="${CMD_VPN_UPSTREAM_AGENTS:-8443}"
# The one way back into the tunnel: CMD's own application, to the Proxmox API of a peer that runs one.
# The application dials this container on PVE_BASE+N and lands on 10.77.0.N:8006 — that port only, from
# that container only. Nothing else on the compose network reaches a peer, and a peer still reaches nothing
# but the two doors above. Its own firewall decides on top of that (the agent installer opens 8006 to .1).
CLIENT="${CMD_VPN_CLIENT:-app}"
PVE_BASE="${CMD_VPN_PVE_BASE:-28000}"
PVE_PORT=8006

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

upstream_ip() { getent hosts "$UPSTREAM" | awk '{print $1; exit}'; }
client_ip() { getent hosts "$CLIENT" | awk '{print $1; exit}'; }

# The network of an address in CIDR form, without a package for one line.
network_of() {
  local cidr="$1" ip="${1%/*}" bits="${1#*/}" o1 o2 o3 o4
  IFS=. read -r o1 o2 o3 o4 <<< "$ip"
  case "$bits" in
    24) printf '%s.%s.%s.0/24' "$o1" "$o2" "$o3" ;;
    16) printf '%s.%s.0.0/16' "$o1" "$o2" ;;
    *)  printf '%s' "$cidr" ;;   # anything else: exactly what is configured, and no guessing
  esac
}

# Each peer is allowed exactly its own address by WireGuard itself, which settles who may speak. Where
# the packets may GO is this, and it is a firewall, not a sysctl: /proc/sys is mounted read-only in a
# container, so `sysctl -w net.ipv4.ip_forward=0` — which stood here — answered "permission denied" into
# /dev/null and changed nothing. Forwarding was on the whole time and the FORWARD policy was ACCEPT, so
# a peer could reach anything on the compose network, the database included, and the other peers with it.
#
# Forwarding has to be on now, because reaching CMD at all means being forwarded to it. The confinement
# is the policy: DROP, with two destinations allowed and nothing else. wg0 to wg0 is not among them, so
# two agents still cannot see each other.
firewall() {
  local ip="$1" addr net
  addr="$(ip -4 -o addr show wg0 | awk '{print $4}' | head -1)"   # 10.77.0.1/24
  net="$(network_of "$addr")"

  iptables -t nat -N CMD-VPN 2>/dev/null || true
  iptables -t nat -F CMD-VPN
  iptables -t nat -C PREROUTING -i wg0 -j CMD-VPN 2>/dev/null || iptables -t nat -A PREROUTING -i wg0 -j CMD-VPN
  iptables -t nat -A CMD-VPN -p tcp -d "${addr%/*}" --dport "$WEB_IN"   -j DNAT --to-destination "$ip:$WEB_OUT"
  iptables -t nat -A CMD-VPN -p tcp -d "${addr%/*}" --dport "$HTTPS_IN" -j DNAT --to-destination "$ip:$HTTPS_OUT"
  iptables -t nat -A CMD-VPN -p tcp -d "${addr%/*}" --dport "$AGENT_IN" -j DNAT --to-destination "$ip:$AGENT_OUT"
  # The reply has to come back the way it went: without this, nginx would answer 10.77.0.x directly and
  # the packet would leave by the compose network's gateway, which knows nothing of the tunnel.
  iptables -t nat -C POSTROUTING -s "$net" -d "$ip" -j MASQUERADE 2>/dev/null \
    || iptables -t nat -A POSTROUTING -s "$net" -d "$ip" -j MASQUERADE

  iptables -N CMD-VPN-FWD 2>/dev/null || true
  iptables -F CMD-VPN-FWD
  iptables -C FORWARD -j CMD-VPN-FWD 2>/dev/null || iptables -I FORWARD 1 -j CMD-VPN-FWD
  iptables -A CMD-VPN-FWD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  iptables -A CMD-VPN-FWD -i wg0 -p tcp -d "$ip" --dport "$WEB_OUT"   -j ACCEPT
  iptables -A CMD-VPN-FWD -i wg0 -p tcp -d "$ip" --dport "$HTTPS_OUT" -j ACCEPT
  iptables -A CMD-VPN-FWD -i wg0 -p tcp -d "$ip" --dport "$AGENT_OUT" -j ACCEPT
  iptables -P FORWARD DROP

  echo "wg0: a peer may reach ${addr%/*} on $WEB_IN, $HTTPS_IN and $AGENT_IN ($UPSTREAM at $ip), and nothing else"
}

# The application to a peer's Proxmox API, and only that (see PVE_BASE above). One DNAT rule per address
# of the tunnel's /24: a rule cannot compute the address from the port, and 253 rules cost nothing.
# The source is rewritten to the hub's tunnel address, which is what the peer's firewall lets in.
pve_path() {
  local cip="$1" addr hub o1 o2 o3 o4 n
  addr="$(ip -4 -o addr show wg0 | awk '{print $4}' | head -1)"
  hub="${addr%/*}"
  [[ "${addr#*/}" == "24" ]] || { echo "wg0: the tunnel is not a /24 — no path to the peers' Proxmox" >&2; return 0; }
  IFS=. read -r o1 o2 o3 o4 <<< "$hub"

  iptables -t nat -N CMD-VPN-PVE 2>/dev/null || true
  iptables -t nat -F CMD-VPN-PVE
  iptables -t nat -C PREROUTING -s "$cip" -p tcp -j CMD-VPN-PVE 2>/dev/null || {
    # the client's address changes when its container is recreated: drop the jump that named the old one
    # (no match is the usual case; under pipefail a grep that finds nothing would end the script)
    { iptables -t nat -S PREROUTING | grep -- '-j CMD-VPN-PVE' || true; } | sed 's/^-A /-D /' | while read -r rule; do
      eval "iptables -t nat $rule" || true
    done
    iptables -t nat -A PREROUTING -s "$cip" -p tcp -j CMD-VPN-PVE
  }
  for n in $(seq 2 254); do
    [[ "$n" == "$o4" ]] && continue
    iptables -t nat -A CMD-VPN-PVE -p tcp --dport "$((PVE_BASE + n))" -j DNAT --to-destination "$o1.$o2.$o3.$n:$PVE_PORT"
  done
  iptables -t nat -C POSTROUTING -o wg0 -p tcp --dport "$PVE_PORT" -j SNAT --to-source "$hub" 2>/dev/null \
    || iptables -t nat -A POSTROUTING -o wg0 -p tcp --dport "$PVE_PORT" -j SNAT --to-source "$hub"

  iptables -N CMD-VPN-FWD 2>/dev/null || true
  # a rule for the client's previous address, if there was one, goes first
  { iptables -S CMD-VPN-FWD | grep -- "-o wg0 .*--dport $PVE_PORT" || true; } | sed 's/^-A /-D /' | while read -r rule; do
    eval "iptables $rule" || true
  done
  iptables -A CMD-VPN-FWD -s "$cip" -o wg0 -p tcp --dport "$PVE_PORT" -j ACCEPT
  echo "wg0: $CLIENT ($cip) may reach a peer's Proxmox API on $PVE_PORT through ports $((PVE_BASE + 2))–$((PVE_BASE + 254)), and nothing else"
}

warn_unreadable "$ISSUED" "peers the hub issued at enrolment"
warn_unreadable "$MANUAL" "peers added by hand"
build
wg-quick up wg0
echo "wg0 is up:"; wg show wg0

if [[ "$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null)" != "1" ]]; then
  echo "wg0: forwarding is off in this container, so a peer reaches the tunnel and nothing behind it." >&2
  echo "     /proc/sys is read-only here, so it cannot be set from inside. In docker-compose.yml, on" >&2
  echo "     this service: sysctls: [\"net.ipv4.ip_forward=1\"]. The tunnel stays up meanwhile." >&2
fi

UP_IP="$(upstream_ip || true)"
if [[ -n "$UP_IP" ]]; then
  firewall "$UP_IP"
else
  echo "wg0: $UPSTREAM does not resolve — no path to CMD is set up; peers connect and reach nothing" >&2
fi
# after firewall(): that one flushes CMD-VPN-FWD, and this appends to it
CL_IP="$(client_ip || true)"
[[ -n "$CL_IP" ]] && pve_path "$CL_IP"

term() { echo "stopping wg0"; wg-quick down wg0 || true; exit 0; }
trap term TERM INT

last="$(fingerprint)"
while sleep 15; do
  # The site's address changes whenever its container is recreated, and a rule pointing at the old one
  # fails quietly — the tunnel is up, the handshake works, and nothing answers. So it is re-read here.
  now_ip="$(upstream_ip || true)"
  if [[ -n "$now_ip" && "$now_ip" != "$UP_IP" ]]; then
    echo "wg0: $UPSTREAM moved to $now_ip — rules rewritten"
    firewall "$now_ip"
    UP_IP="$now_ip"
    CL_IP=""   # firewall() flushed the forward chain: the application's rule goes back on below
  fi
  now_cl="$(client_ip || true)"
  if [[ -n "$now_cl" && "$now_cl" != "$CL_IP" ]]; then
    pve_path "$now_cl"
    CL_IP="$now_cl"
  fi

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
