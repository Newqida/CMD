#!/usr/bin/env bash
# The hub's own certificate authority for agents (platform/protocols.md, «Взаимный TLS»).
#
#   scripts/agent-ca-init.sh                  # create what is missing, touch nothing that exists
#   scripts/agent-ca-init.sh --sans a,b,1.2.3.4   # names and addresses agents use to reach the hub
#   scripts/agent-ca-init.sh --reissue-server     # new listener certificate (after the address changes)
#
# Makes data/agent-ca/:
#   ca.crt / ca.key         the CA itself — the key never leaves this machine, 10 years
#   server.crt / server.key the certificate of the agent listener in nginx, 2 years, signed by that CA
#
# Agents trust this CA and nothing else, so no Let's Encrypt and no corporate PKI is needed: these
# certificates are between the hub and its own agents and mean nothing to a browser.
#
# Run by install.sh and safe to run again at any time: it never overwrites a key that already exists,
# because overwriting the CA would lock out every agent at once.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

CA_DIR="data/agent-ca"
CA_DAYS=3650
SERVER_DAYS=730
# uid:gid of the nextjs user inside cc-app — it reads the key to sign agent certificates
# uid 1001 is the unprivileged user inside the containers. A native install runs the application as an
# account of its own and passes it here, because the same files have to be readable by whoever runs CMD.
OWNER="${CMD_CA_OWNER:-1001:1001}"

SANS=""
REISSUE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sans) SANS="${2:-}"; shift 2 ;;
    --reissue-server) REISSUE=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

command -v openssl >/dev/null || { echo "openssl not found" >&2; exit 1; }

# The addresses agents dial. Given on the command line, else CMD_AGENT_SANS from .env, else the host of
# NEXTAUTH_URL plus this machine's private addresses — the LAN path works even without a public name.
if [ -z "$SANS" ] && [ -f .env ]; then
  SANS="$(grep -E '^CMD_AGENT_SANS=' .env | tail -1 | cut -d= -f2- | tr -d '"'"'"'')"
fi
if [ -z "$SANS" ]; then
  host="$(grep -E '^NEXTAUTH_URL=' .env 2>/dev/null | tail -1 | sed -E 's#^NEXTAUTH_URL=https?://##; s#[:/].*$##')"
  # real interfaces only: docker bridges and veth pairs are addresses no agent can ever dial
  ips="$(ip -o -4 addr show scope global 2>/dev/null \
    | awk '$2 !~ /^(docker|br-|veth|lo)/ {split($4,a,"/"); print a[1]}' \
    | grep -E '^(10|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.' | paste -sd, -)"
  # Deduplicated: the host of NEXTAUTH_URL is usually one of this machine's own addresses as well, and
  # the certificate then carried it twice — harmless, and the kind of detail that makes a reader wonder
  # what else in it is wrong.
  SANS="$(printf '%s,%s' "${host:-cmd}" "${ips:-127.0.0.1}" | tr ',' '\n' | awk 'NF && !seen[$0]++' | paste -sd, -)"
fi

mkdir -p "$CA_DIR"
chmod 750 "$CA_DIR"

# --- the CA itself ---------------------------------------------------------
if [ -s "$CA_DIR/ca.key" ] && [ -s "$CA_DIR/ca.crt" ]; then
  echo "CA: already there, left alone ($CA_DIR/ca.crt)"
else
  if [ -e "$CA_DIR/ca.key" ] || [ -e "$CA_DIR/ca.crt" ]; then
    echo "CA: $CA_DIR holds half a CA — move it aside by hand, I will not guess" >&2
    exit 1
  fi
  openssl ecparam -name prime256v1 -genkey -noout -out "$CA_DIR/ca.key" || exit 1
  openssl req -new -x509 -sha256 -key "$CA_DIR/ca.key" -days "$CA_DAYS" \
    -subj "/CN=CMD Agent CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$CA_DIR/ca.crt" || exit 1
  echo "CA: created, 10 years ($CA_DIR/ca.crt)"
fi

# --- the certificate of the agent listener --------------------------------
san_args=""
IFS=','
for n in $SANS; do
  n="$(echo "$n" | tr -d ' ')"
  [ -z "$n" ] && continue
  if echo "$n" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
    san_args="${san_args}IP:$n,"
  else
    san_args="${san_args}DNS:$n,"
  fi
done
unset IFS
san_args="${san_args%,}"
[ -z "$san_args" ] && { echo "no usable names for the listener certificate" >&2; exit 1; }

need_server=1
if [ -s "$CA_DIR/server.crt" ] && [ -s "$CA_DIR/server.key" ] && [ -z "$REISSUE" ]; then
  have="$(openssl x509 -in "$CA_DIR/server.crt" -noout -text 2>/dev/null | grep -A1 'Subject Alternative Name' | tail -1)"
  need_server=""
  IFS=','
  for want in $san_args; do
    # openssl prints what it stored as "DNS:name" and "IP Address:1.2.3.4" — compare in that spelling
    want="$(echo "$want" | tr -d ' ' | sed 's/^IP:/IP Address:/')"
    echo "$have" | grep -qF "$want" || need_server=1
  done
  unset IFS
  [ -z "$need_server" ] && echo "listener: certificate covers $san_args, left alone"
fi

if [ -n "$need_server" ]; then
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  openssl ecparam -name prime256v1 -genkey -noout -out "$tmp/server.key" || exit 1
  openssl req -new -sha256 -key "$tmp/server.key" -subj "/CN=cmd-agents" -out "$tmp/server.csr" || exit 1
  printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' "$san_args" > "$tmp/ext.cnf"
  openssl x509 -req -in "$tmp/server.csr" -CA "$CA_DIR/ca.crt" -CAkey "$CA_DIR/ca.key" \
    -days "$SERVER_DAYS" -sha256 -set_serial "0x$(openssl rand -hex 8)" \
    -extfile "$tmp/ext.cnf" -out "$tmp/server.crt" || exit 1
  mv "$tmp/server.key" "$CA_DIR/server.key"
  mv "$tmp/server.crt" "$CA_DIR/server.crt"
  echo "listener: certificate issued for $san_args"
fi

chmod 600 "$CA_DIR"/*.key
chmod 644 "$CA_DIR"/*.crt
# Giving the key away needs root, and an installer run by an ordinary user is the normal case, not the
# exception — without this the CA stays readable only by the person who installed CMD, and cc-app, which
# runs as uid 1001 and signs every agent certificate with that key, cannot read it. The error was noted
# and the install went on, which left mutual TLS to fail later, where nothing connects it to this step.
AS_ROOT=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null; then
  AS_ROOT="sudo"
  sudo -n true 2>/dev/null || echo "  sudo will ask for your password: $CA_DIR has to be readable by uid 1001 inside cc-app"
fi
# stderr is not swallowed here: a sudo that wants a password has to be able to say so.
if ! $AS_ROOT chown -R "$OWNER" "$CA_DIR"; then
  echo "note: could not chown $CA_DIR to $OWNER — do it as root ('sudo chown -R $OWNER $CA_DIR'), cc-app reads the key"
fi
echo "done: $CA_DIR"
