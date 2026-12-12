#!/usr/bin/env bash
# The private link between CMD and its agents: keys, peers, and the state of the tunnel.
#
#   scripts/vpn.sh init                 # hub key pair and wg0.conf — once
#   scripts/vpn.sh peer add srv-01      # a peer for one agent; prints its configuration ONCE
#   scripts/vpn.sh peer list            # who may come in, and when each was last seen
#   scripts/vpn.sh peer remove srv-01   # revoke one
#   scripts/vpn.sh show                 # what the running tunnel says
#
# Nothing here reaches the hub's database: a peer is a public key and an address, and that is all the
# tunnel needs to know. Revoking an agent in CMD and removing its peer here are two separate acts on
# purpose — the first stops it being believed, the second stops it connecting at all.
#
# The keys live in data/vpn, owned by root, mode 600. They are not in the image and not in the database;
# back them up with the rest of data/.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

DIR="${CMD_VPN_DIR:-data/vpn}"
CONF="$DIR/wg0.conf"
NET="${CMD_VPN_NET:-10.77.0}"          # a /24; the hub takes .1 and peers start at .2
PORT="${CMD_VPN_PORT:-48400}"          # the range the port standard keeps for this (INSTALL.md)
SERVICE="${CMD_VPN_SERVICE:-cc-vpn}"

note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
command -v wg >/dev/null || die "wireguard-tools is not installed here — apt install wireguard-tools (the keys are made on the host, not in the container)"

endpoint_of() {
  # What a peer must dial. The address people open CMD at is the best guess there is; it is printed, not
  # assumed, so a wrong one is visible before an agent is sent away with it.
  local host="${CMD_VPN_ENDPOINT:-}"
  if [[ -z "$host" && -f .env ]]; then
    host="$(sed -n 's|^NEXTAUTH_URL=https\{0,1\}://\([^:/]*\).*|\1|p' .env | head -1)"
  fi
  # No apostrophe in the fallback: inside ${x:-word} it would open a quote and swallow the rest of the file.
  printf '%s:%s' "${host:-<the address of this machine from outside>}" "$PORT"
}

init() {
  [[ -f "$CONF" ]] && die "$CONF already exists — the tunnel is set up (scripts/vpn.sh show)"
  mkdir -p "$DIR"; chmod 700 "$DIR"
  umask 077
  wg genkey > "$DIR/hub.key"
  wg pubkey < "$DIR/hub.key" > "$DIR/hub.pub"
  cat > "$CONF" <<EOF
# CMD's end of the private link. Written by scripts/vpn.sh — peers are appended below.
# Each peer is allowed exactly its own address: an agent can reach CMD and nothing else, and two agents
# cannot reach each other.
[Interface]
Address = ${NET}.1/24
ListenPort = ${PORT}
PrivateKey = $(cat "$DIR/hub.key")
EOF
  chmod 600 "$CONF" "$DIR/hub.key"
  note "hub key pair in $DIR (mode 600) — back it up with the rest of data/"
  note "public key: $(cat "$DIR/hub.pub")"
  note "endpoint agents will dial: $(endpoint_of)"
  note "start it: docker compose --profile vpn up -d"
}

next_address() {
  local used last
  used="$(grep -o "${NET}\.[0-9]\+" "$CONF" | sed "s|${NET}\.||" | sort -n | tail -1)"
  last="${used:-1}"
  [[ "$last" -ge 254 ]] && die "no free address left in ${NET}.0/24 — set CMD_VPN_NET to another /24"
  printf '%s.%s' "$NET" "$((last + 1))"
}

peer_add() {
  local name="${1:-}"
  [[ -n "$name" ]] || die "name the peer: scripts/vpn.sh peer add srv-01"
  [[ -f "$CONF" ]] || die "no tunnel yet — scripts/vpn.sh init"
  grep -q "^# peer: $name\$" "$CONF" && die "a peer named $name is already there (scripts/vpn.sh peer list)"
  umask 077
  local key pub addr
  key="$(wg genkey)"; pub="$(printf '%s' "$key" | wg pubkey)"; addr="$(next_address)"
  cat >> "$CONF" <<EOF

# peer: $name
[Peer]
PublicKey = $pub
AllowedIPs = ${addr}/32
EOF
  printf '\n\033[1mThe agent on %s needs this, and it is shown once:\033[0m\n\n' "$name"
  cat <<EOF
[Interface]
Address = ${addr}/32
PrivateKey = $key

[Peer]
PublicKey = $(cat "$DIR/hub.pub")
Endpoint = $(endpoint_of)
AllowedIPs = ${NET}.1/32
PersistentKeepalive = 25
EOF
  printf '\n'
  note "CMD is ${NET}.1 inside the tunnel — the agent's CMD_HUB_URL can use that address instead of a public one"
  note "the private key above was never written to disk here; if it is lost, remove the peer and add it again"
}

peer_list() {
  [[ -f "$CONF" ]] || die "no tunnel yet — scripts/vpn.sh init"
  printf '%-24s %-20s %s\n' "PEER" "ADDRESS" "PUBLIC KEY"
  # AllowedIPs comes last in a block, so that is where a peer is complete — printing on PublicKey would
  # pair each name with the address of the peer before it.
  awk '/^# peer: /{name=substr($0,9)} /^PublicKey/{key=$3} /^AllowedIPs/{if(name!=""){printf "%-24s %-20s %s\n", name, $3, key; name=""}}' "$CONF"
}

peer_remove() {
  local name="${1:-}"
  [[ -n "$name" ]] || die "name the peer: scripts/vpn.sh peer remove srv-01"
  grep -q "^# peer: $name\$" "$CONF" || die "no peer named $name"
  # Delete the block from its comment to the line before the next blank-comment pair, leaving the rest alone.
  python3 - "$CONF" "$name" <<'PY'
import io, sys
conf, name = sys.argv[1], sys.argv[2]
lines = io.open(conf, encoding='utf-8').read().split('\n')
out, skip = [], False
for line in lines:
    if line.strip() == f'# peer: {name}':
        skip = True
        while out and out[-1].strip() == '': out.pop()
        continue
    if skip and line.startswith('# peer: '):
        skip = False
    if not skip:
        out.append(line)
text = '\n'.join(out).rstrip('\n') + '\n'
# keep one blank line before every peer block, so the file reads the same after a removal as before one
text = text.replace('\n# peer: ', '\n\n# peer: ').replace('\n\n\n# peer: ', '\n\n# peer: ')
io.open(conf, 'w', encoding='utf-8').write(text)
PY
  note "$name removed — the running tunnel picks it up within fifteen seconds"
}

show() {
  docker compose exec -T "${SERVICE#cc-}" wg show wg0 2>/dev/null \
    || docker exec "$SERVICE" wg show wg0 2>/dev/null \
    || die "the tunnel container is not running (docker compose --profile vpn up -d)"
}

case "${1:-}" in
  init) init ;;
  peer) shift; case "${1:-}" in
          add) shift; peer_add "${1:-}" ;;
          list) peer_list ;;
          remove) shift; peer_remove "${1:-}" ;;
          *) die "peer add <name> | peer list | peer remove <name>" ;;
        esac ;;
  show) show ;;
  *) sed -n '2,12p' "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"; exit 2 ;;
esac
