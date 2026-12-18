#!/usr/bin/env bash
# Lets the CMD web terminal into this server. Run as root, after the agent is enrolled:
#
#   cmd-agent-setup-terminal                 # explains what it will do and asks
#   cmd-agent-setup-terminal --yes           # no question (the installer asked already)
#   cmd-agent-setup-terminal --user admin    # the account the terminal logs in as (default: root)
#   cmd-agent-setup-terminal --address 192.0.2.20 --port 2222   # how the hub reaches this SSH server
#   cmd-agent-setup-terminal --from 192.0.2.10              # accept the key only from this address
#   cmd-agent-setup-terminal --remove        # take the terminal's key out again
#
# The terminal is SSH from the hub to this machine, so three things have to be true, and nothing set them
# before this script: an SSH server runs here, the terminal's public key is in the account's authorized_keys,
# and the hub has this machine in its terminal list with its host keys, so the first connection is checked
# rather than trusted. This script does all three:
#   1. installs and starts openssh-server when there is none (apt, dnf, yum or zypper);
#   2. tells the hub — over the agent's own token, and its certificate when it has one — where this SSH server
#      answers and which host keys it has; the hub adds the machine to the terminal and answers with its key;
#   3. puts that key into the account's authorized_keys as one marked line, with "restrict,pty": a shell and
#      nothing else (no forwarding of ports, agents or X11). --from adds from="…", for a hub whose address the
#      server sees reliably.
# Running it again changes nothing that is already right. --remove takes the line out; the machine stays in
# the hub's list until an admin removes it there (or the agent is revoked, which removes it too).
set -euo pipefail

STATE=/var/lib/cmd-agent
CONF=/etc/default/cmd-agent
MARK="cmd-terminal"
yes=""; remove=""; user="root"; address=""; port=""; from=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) yes=1; shift ;;
    --remove) remove=1; shift ;;
    --user) user="$2"; shift 2 ;;
    --address) address="$2"; shift 2 ;;
    --port) port="$2"; shift 2 ;;
    --from) from="$2"; shift 2 ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

die() { echo "cmd-agent-setup-terminal: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "root is required"
case "$user" in ''|*[!a-z0-9_-]*) die "--user: a plain user name" ;; esac
case "$user" in [0-9-]*) die "--user: a plain user name" ;; esac
home="$(getent passwd "$user" | cut -d: -f6 || true)"
[ -n "$home" ] && [ -d "$home" ] || die "no user $user with a home folder on this machine"
keys="$home/.ssh/authorized_keys"

if [ -n "$remove" ]; then
  if [ -f "$keys" ] && grep -q " $MARK\$" "$keys"; then
    tmp="$(mktemp)"; grep -v " $MARK\$" "$keys" > "$tmp" || true
    cat "$tmp" > "$keys"; rm -f "$tmp"
    echo "the terminal's key was taken out of $keys"
  else
    echo "the terminal's key is not in $keys — nothing to take out"
  fi
  echo "the machine is still in CMD's terminal list until it is removed there (Terminal → machines)"
  exit 0
fi

[ -s "$STATE/token" ] || die "the agent is not enrolled ($STATE/token is missing) — run the agent's install.sh first"
hub="$(cat "$STATE/hub" 2>/dev/null || true)"
[ -n "$hub" ] || hub="$(sed -n 's/^CMD_HUB_URL=//p' "$CONF" 2>/dev/null | tail -1 | tr -d '"')"
[ -n "$hub" ] || die "the hub's address is unknown ($STATE/hub and CMD_HUB_URL in $CONF are both empty)"

if [ -z "$yes" ]; then
  cat <<EOF
Let the CMD web terminal into this server? This will:
  - install and start an SSH server, if there is none ($(command -v sshd >/dev/null 2>&1 && echo "there is one" || echo "there is none now"))
  - add this machine to the terminal on $hub, with its host keys
  - put the terminal's key into $keys (a shell only; anyone who is an admin in CMD can then open one here as $user)
EOF
  [ -t 0 ] || die "no terminal to ask in — run it with --yes"
  read -r -p "Go ahead? [y/N] " ans
  case "$ans" in y|Y|yes|д|да) ;; *) echo "nothing changed"; exit 0 ;; esac
fi

# 1. an SSH server
if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
  echo "installing openssh-server"
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get install -y -q openssh-server >/dev/null
  elif command -v dnf >/dev/null; then dnf install -y -q openssh-server >/dev/null
  elif command -v yum >/dev/null; then yum install -y -q openssh-server >/dev/null
  elif command -v zypper >/dev/null; then zypper --non-interactive -q install openssh >/dev/null
  else die "no package manager this script knows — install an SSH server by hand and run it again"
  fi
fi
# Debian names the unit ssh, the Red Hat and SUSE families sshd
if command -v systemctl >/dev/null; then
  systemctl enable --now ssh.service >/dev/null 2>&1 || systemctl enable --now sshd.service >/dev/null 2>&1 \
    || echo "  note: the SSH server could not be started by systemd — start it by hand"
fi
sshd_bin="$(command -v sshd || echo /usr/sbin/sshd)"
[ -n "$port" ] || port="$("$sshd_bin" -T 2>/dev/null | awk '$1=="port"{print $2; exit}')"
[ -n "$port" ] || port=22

# 2. tell the hub
hostkeys="$(for f in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
  [ -s "$f" ] && awk '{printf "\"%s %s\",", $1, $2}' "$f"; done)"
[ -n "$hostkeys" ] || die "no host keys in /etc/ssh — the SSH server has not made them (run ssh-keygen -A)"
body="{\"port\":$port,\"user\":\"$user\",${address:+\"host\":\"$address\",}\"hostKeys\":[${hostkeys%,}]}"

url="$hub"; curl_tls=()
grep -qiE '^CMD_AGENT_INSECURE=("?)(1|true|yes|on)' "$CONF" 2>/dev/null && curl_tls+=(-k)
# an agent with a client certificate is held to it by the hub, and the certificate is only checked on the
# agents' own listener — so that is where the call goes, the way the agent's own calls go
if [ -s "$STATE/client.crt" ] && [ -s "$STATE/client.key" ] && [ -s "$STATE/hub-mtls-url" ]; then
  url="$(cat "$STATE/hub-mtls-url")"
  curl_tls+=(--cert "$STATE/client.crt" --key "$STATE/client.key")
  [ -s "$STATE/hub-ca.crt" ] && curl_tls+=(--cacert "$STATE/hub-ca.crt")
fi
url="${url%/}"
answer="$(mktemp)"; trap 'rm -f "$answer"' EXIT
code="$(curl -sS -m 20 ${curl_tls[@]+"${curl_tls[@]}"} -o "$answer" -w '%{http_code}' \
  -H "Authorization: Bearer $(cat "$STATE/token")" -H 'Content-Type: application/json' \
  --data "$body" "$url/api/agent/terminal" || echo 000)"
if [ "$code" != 200 ]; then
  die "the hub refused (HTTP $code): $(sed -n 's/.*"error": *"\([^"]*\)".*/\1/p' "$answer" | head -1)"
fi
pubkey="$(sed -n 's/.*"publicKey": *"\([^"]*\)".*/\1/p' "$answer")"
alias="$(sed -n 's/.*"alias": *"\([^"]*\)".*/\1/p' "$answer")"
case "$pubkey" in "ssh-ed25519 "*) ;; *) die "the hub's answer carried no terminal key" ;; esac

# 3. the key, one marked line, replaced rather than added again
opts="restrict,pty"; [ -n "$from" ] && opts="from=\"$from\",$opts"
line="$opts $(echo "$pubkey" | awk '{print $1, $2}') $MARK"
group="$(id -gn "$user")"
install -d -m 700 -o "$user" -g "$group" "$home/.ssh"
touch "$keys"; chown "$user:$group" "$keys"; chmod 600 "$keys"
if grep -qxF "$line" "$keys"; then
  echo "the terminal's key is already in $keys"
else
  tmp="$(mktemp)"; { grep -v " $MARK\$" "$keys" || true; echo "$line"; } > "$tmp"
  cat "$tmp" > "$keys"; rm -f "$tmp"
  echo "the terminal's key is in $keys (restrict,pty${from:+, from $from})"
fi

echo "this machine is in CMD's terminal as \"$alias\" ($user, port $port)"
if grep -qE '"hostKeys": *"known"' "$answer"; then
  echo "  note: the hub already had host keys for this address and kept them; if this server was reinstalled, an admin removes its line from data/ssh/known_hosts on the hub"
fi
if grep -qE '"terminalModule": *false' "$answer"; then
  echo "  note: the terminal is switched off on this hub (site.json, modules.terminal) — it shows up once it is switched on"
fi
