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
# Three files, because three different things write them:
#   wg0.base.conf  the hub's own end — made here, root only, holds the private key
#   manual.conf    peers added by hand with "peer add" — root only
#   peers/peers.conf  peers the hub issued at enrolment — written by the application (lib/vpn.ts)
# The tunnel container reads all three and brings up the sum of them.
BASE="$DIR/wg0.base.conf"
MANUAL="$DIR/manual.conf"
ISSUED="$DIR/peers/peers.conf"
APP_UID="${CMD_APP_UID:-1001}"
NET="${CMD_VPN_NET:-10.77.0}"          # a /24; the hub takes .1 and peers start at .2
PORT="${CMD_VPN_PORT:-48400}"          # the range the port standard keeps for this (INSTALL.md)
SERVICE="${CMD_VPN_SERVICE:-cc-vpn}"

note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
# The keys are made on the host, not in the container, so wg has to be here. "init" is the act of turning
# the tunnel on, run as root, so it installs the one package itself from the distribution's repository;
# everything else only reads, and says what is missing.
if ! command -v wg >/dev/null && [[ "${1:-}" == "init" && "$(id -u)" -eq 0 ]]; then
  note "wireguard-tools is not installed here — installing it (the hub's keys are made on this machine)"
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
command -v wg >/dev/null || die "wireguard-tools is not installed here — apt install wireguard-tools (the keys are made on the host, not in the container)"

endpoint_of() {
  # What a peer must dial. The address people open CMD at is the best guess there is; it is printed, not
  # assumed, so a wrong one is visible before an agent is sent away with it.
  local host="${CMD_VPN_ENDPOINT:-}"
  # install.sh writes the answer to .env, and runs this through sudo, which leaves the environment behind
  [[ -z "$host" && -f .env ]] && host="$(sed -n 's/^CMD_VPN_ENDPOINT=//p' .env | tr -d '"' | tail -1)"
  [[ "$host" == *:* ]] && { printf '%s' "$host"; return; }
  if [[ -z "$host" && -f .env ]]; then
    host="$(sed -n 's|^NEXTAUTH_URL=https\{0,1\}://\([^:/]*\).*|\1|p' .env | head -1)"
  fi
  # No apostrophe in the fallback: inside ${x:-word} it would open a quote and swallow the rest of the file.
  printf '%s:%s' "${host:-<the address of this machine from outside>}" "$PORT"
}

# Is the guessed endpoint one that only this network can reach? An address from RFC 1918 or the loopback
# is exactly what NEXTAUTH_URL holds on a hub at home, and the agents this tunnel exists for are
# elsewhere. The guess stays — it is right for a site whose servers are in the same building — but it is
# said to be a guess, because a private address printed as "endpoint agents will dial" is a wrong answer
# in a confident tone, and it costs an evening to find.
endpoint_is_local() {
  case "${1%%:*}" in
    10.*|127.*|169.254.*|192.168.*|localhost) return 0 ;;
    172.1[6-9].*|172.2[0-9].*|172.3[01].*)    return 0 ;;
    *) return 1 ;;
  esac
}
note_if_local() {
  endpoint_is_local "$1" || return 0
  note "note: $1 belongs to this network only — an agent outside it will never hand-shake with that."
  note "      Put this machine's public address or DNS name in CMD_VPN_ENDPOINT (.env), and forward"
  note "      $PORT/udp to it. Agents inside this network are fine as it stands."
}

init() {
  [[ -f "$BASE" ]] && die "$BASE already exists — the tunnel is set up (scripts/vpn.sh show)"
  [[ "$(id -u)" -eq 0 ]] || die "init makes the hub's private key and the folder it lives in: sudo scripts/vpn.sh init"
  mkdir -p "$DIR" "$DIR/pub" "$DIR/peers"; chmod 700 "$DIR"
  # The folder is usually already there — data/ is made by whoever ran install.sh, and a bind mount makes
  # one too — so it is taken rather than assumed. Mode 700 on a folder owned by someone else is a wall
  # the tunnel container cannot climb: it runs as root with every capability dropped, DAC_OVERRIDE
  # included, so it cannot even enter to read the key. It then says the configuration is missing while
  # the file is plainly there, which is a bad half-hour for anyone.
  chown 0:0 "$DIR"
  umask 077
  wg genkey > "$DIR/hub.key"
  wg pubkey < "$DIR/hub.key" > "$DIR/pub/hub.pub"
  cat > "$BASE" <<EOF
# CMD's end of the private link. Written by scripts/vpn.sh init.
# The tunnel container brings up this plus manual.conf plus peers/peers.conf.
# Each peer is allowed exactly its own address: an agent can reach CMD and nothing else, and two agents
# cannot reach each other.
[Interface]
Address = ${NET}.1/24
ListenPort = ${PORT}
PrivateKey = $(cat "$DIR/hub.key")
EOF
  : > "$MANUAL"
  chmod 600 "$BASE" "$MANUAL" "$DIR/hub.key"
  # The public key is the one thing the application may read, and the peer list the one thing it writes.
  # The private key is in neither folder, so a hole in the application cannot reach it.
  chmod 755 "$DIR/pub"; chmod 644 "$DIR/pub/hub.pub"
  # The peer list is written by the application (uid 1001) and read by the tunnel container, which is
  # root with no capabilities: group bits are not its to use, so the readable bit has to be the last one.
  # It costs nothing — public keys and tunnel addresses, in a folder root alone can enter.
  : > "$ISSUED"; chmod 755 "$DIR/peers"; chmod 644 "$ISSUED"
  chown -R "$APP_UID" "$DIR/peers" 2>/dev/null || note "could not give $DIR/peers to uid $APP_UID — run this as root, or the hub cannot write its peer list"
  note "hub key pair in $DIR (mode 600) — back it up with the rest of data/"
  note "public key: $(cat "$DIR/pub/hub.pub")"
  ep="$(endpoint_of)"
  note "endpoint agents will dial: $ep"
  note_if_local "$ep"
  if [[ -f .env ]] && grep -q '^CMD_VPN_ENDPOINT=.' .env; then
    note "CMD_VPN_ENDPOINT is set in .env — servers that enrol from now on get their place in the tunnel"
  else
    note "put that in .env as CMD_VPN_ENDPOINT, or the hub hands out no peers at enrolment"
  fi
  note "start it: docker compose --profile vpn up -d"
}

# The range is split so two hands can hand out addresses without talking to each other: the hub issues
# .2 upwards as servers enrol (lib/vpn.ts), and everything added here starts at .200. Without the split
# an agent and a laptop could be given the same address, which fails in a way nobody enjoys diagnosing.
MANUAL_FIRST=200

next_address() {
  local host
  for ((host = MANUAL_FIRST; host <= 254; host++)); do
    grep -q "${NET}\.${host}/" "$MANUAL" 2>/dev/null && continue
    grep -q "${NET}\.${host}/" "$ISSUED" 2>/dev/null && continue
    printf '%s.%s' "$NET" "$host"
    return 0
  done
  die "no address left for a hand-added peer in ${NET}.${MANUAL_FIRST}-254 — set CMD_VPN_NET to another /24"
}


peer_add() {
  local name="${1:-}"
  [[ -n "$name" ]] || die "name the peer: scripts/vpn.sh peer add srv-01"
  [[ -f "$BASE" ]] || die "no tunnel yet — scripts/vpn.sh init"
  grep -q "^# peer: $name\$" "$MANUAL" 2>/dev/null && die "a peer named $name is already there (scripts/vpn.sh peer list)"
  umask 077
  local key pub addr
  key="$(wg genkey)"; pub="$(printf '%s' "$key" | wg pubkey)"; addr="$(next_address)"
  cat >> "$MANUAL" <<EOF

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
PublicKey = $(cat "$DIR/pub/hub.pub")
Endpoint = $(endpoint_of)
AllowedIPs = ${NET}.1/32
PersistentKeepalive = 25
EOF
  printf '\n'
  note "CMD is ${NET}.1 inside the tunnel — the agent's CMD_HUB_URL can use that address instead of a public one"
  note "the private key above was never written to disk here; if it is lost, remove the peer and add it again"
}

peer_list() {
  [[ -f "$BASE" ]] || die "no tunnel yet — scripts/vpn.sh init"
  printf '%-24s %-10s %-16s %s\n' "PEER" "ADDED" "ADDRESS" "PUBLIC KEY"
  # AllowedIPs comes last in a block, so that is where a peer is complete — printing on PublicKey would
  # pair each name with the address of the peer before it.
  awk -v how="by hand" '/^# peer: /{name=substr($0,9)} /^PublicKey/{key=$3} /^AllowedIPs/{if(name!=""){printf "%-24s %-10s %-16s %s\n", name, how, $3, key; name=""}}' "$MANUAL" 2>/dev/null
  # The hub writes its own list with the hostname as the comment, so the same shape reads it.
  awk -v how="enrolled" '/^# /{name=substr($0,3)} /^PublicKey/{key=$3} /^AllowedIPs/{if(name!=""){printf "%-24s %-10s %-16s %s\n", name, how, $3, key; name=""}}' "$ISSUED" 2>/dev/null
}

peer_remove() {
  local name="${1:-}"
  [[ -n "$name" ]] || die "name the peer: scripts/vpn.sh peer remove srv-01"
  grep -q "^# peer: $name\$" "$MANUAL" 2>/dev/null || die "no peer named $name was added by hand — a peer the hub issued at enrolment goes when you revoke that agent in Settings"
  # Delete the block from its comment to the line before the next blank-comment pair, leaving the rest alone.
  python3 - "$MANUAL" "$name" <<'PY'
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
