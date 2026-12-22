#!/usr/bin/env bash
# cmd-agent-setup-proxmox — let CMD see and drive this Proxmox host's guests, through the private tunnel.
#
# Run on the Proxmox host, as root, after the agent is enrolled with the tunnel on. Asks first, then:
#   1. a Proxmox role CMDGuests: look at the node, its storage and guests, and start / stop / reboot them.
#      Nothing else — no creating, no deleting, no console, no configuration. With --backups also VM.Backup and
#      Datastore.AllocateSpace, for the plans of the Backups page; run again without it, and they are gone;
#   2. a user cmd@pve without a password, and an API token cmd@pve!cmd for it (made new on every run, so
#      running this again is also how the token is rotated);
#   3. one firewall rule: port 8006 from the CMD hub's tunnel address, on the tunnel interface, nothing more;
#   4. pve-platform.json beside the agent's own token (root only), which the agent hands to CMD once, over
#      its client certificate (agent/platform.go).
#
# --yes skips the question (for the installer, which asked already). --remove takes all four back.
set -euo pipefail
# pveum is Perl, and a server whose locale is not generated answers every call with a screen of warnings
export LC_ALL=C.UTF-8

STATE="${CMD_AGENT_STATE:-/var/lib/cmd-agent}"
IFACE="${CMD_AGENT_VPN_IFACE:-cmd0}"
USER_ID="cmd@pve"
TOKEN_NAME="cmd"
ROLE="CMDGuests"
USER_NOTE="guests through the tunnel"
PRIVS="VM.Audit VM.PowerMgmt Sys.Audit Datastore.Audit"
MARK="# CMD hub through the tunnel (cmd-agent-setup-proxmox)"

yes=""; remove=""; verbose=""; does="start, shut down, reboot and stop them"
for a in "$@"; do
  case "$a" in
    --yes|-y) yes=1 ;;
    --verbose) verbose=1 ;;
    --backups) PRIVS="$PRIVS VM.Backup Datastore.AllocateSpace"; does="$does, and make backups of them" ;;
    --remove) remove=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 1 ;;
  esac
done

# with --yes the steps are named only with --verbose: the installer says one line for all of them
step() { [ -z "$yes" ] || [ -n "$verbose" ] && echo "$*"; return 0; }
die() { echo "cmd-agent-setup-proxmox: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run it as root"
[ -d /etc/pve ] && command -v pveum >/dev/null || die "this is not a Proxmox VE host (no /etc/pve or pveum)"

NODE="$(uname -n)"
HOSTFW="/etc/pve/nodes/$NODE/host.fw"

# --------------------------------------------------------------------------------------------------
if [ -n "$remove" ]; then
  pveum user token remove "$USER_ID" "$TOKEN_NAME" 2>/dev/null && echo "token $USER_ID!$TOKEN_NAME removed" || true
  # the same name may be an account a person made for the site's collector (INSTALL.md): that one has another comment
  if grep -qF "$USER_NOTE" <<<"$(tr '{' '\n' <<<"$(pveum user list --output-format json 2>/dev/null)" | grep "\"userid\":\"$USER_ID\"")"; then
    pveum user delete "$USER_ID" 2>/dev/null && echo "user $USER_ID removed" || true
  else
    pveum acl delete / -user "$USER_ID" -role "$ROLE" 2>/dev/null || true
    echo "user $USER_ID was not made by this command — left alone"
  fi
  pveum role delete "$ROLE" 2>/dev/null && echo "role $ROLE removed" || true
  if [ -f "$HOSTFW" ] && grep -qF "$MARK" "$HOSTFW"; then
    grep -vF "$MARK" "$HOSTFW" > "$HOSTFW.cmd-tmp" && cat "$HOSTFW.cmd-tmp" > "$HOSTFW" && rm -f "$HOSTFW.cmd-tmp"
    echo "firewall rule removed from $HOSTFW"
  fi
  rm -f "$STATE/pve-platform.json" "$STATE/pve-platform.sent"
  echo "done. CMD keeps showing this server, without its node and guests; remove the connection there too if you like."
  exit 0
fi

# --------------------------------------------------------------------------------------------------
# The hub's address in the tunnel is whatever the agent's tunnel lets in: the one peer of cmd0.
command -v wg >/dev/null || die "wg is not installed — enrol the agent with the tunnel on first"
HUB="$(wg show "$IFACE" allowed-ips 2>/dev/null | awk '{print $2}' | cut -d/ -f1 | head -1)"
[ -n "$HUB" ] || die "the tunnel interface $IFACE is not up — enrol the agent with the tunnel on first"
[ -s "$STATE/token" ] || die "the agent is not enrolled ($STATE/token is missing)"
[ -r /etc/pve/pve-root-ca.pem ] || die "/etc/pve/pve-root-ca.pem is missing"

# under --yes (the installer) one line at the end says what was done; by hand, the whole plan comes first
if [ -z "$yes" ] || [ -n "$verbose" ]; then
cat <<EOF
This lets CMD show this server's node and guests and $does.
On $NODE it will:
  - create the Proxmox role $ROLE ($PRIVS)
  - create the user $USER_ID (no password) and a new API token $USER_ID!$TOKEN_NAME
  - allow TCP 8006 from $HUB on $IFACE only, in $HOSTFW
  - leave the token for the agent to hand to CMD over its certificate
Undo at any time with: cmd-agent-setup-proxmox --remove
EOF
fi
if [ -z "$yes" ]; then
  [ -t 0 ] || die "not a terminal — run it interactively, or pass --yes"
  read -r -p "Go ahead? [y/N] " ans
  case "$ans" in y|Y|yes|YES|д|Д|да|Да) ;; *) echo "nothing changed"; exit 0 ;; esac
fi

# 1. role — made or brought to exactly these privileges
# the list is read whole first: grep -q stops at the first match, and pveum, cut off mid-write, would fail the pipe
if grep -q "\"roleid\":\"$ROLE\"" <<<"$(pveum role list --output-format json)"; then
  pveum role modify "$ROLE" -privs "$PRIVS"
else
  pveum role add "$ROLE" -privs "$PRIVS"
fi
step "role $ROLE: $PRIVS"

# 2. user, its rights on the whole tree, and a fresh token that inherits them
grep -q "\"userid\":\"$USER_ID\"" <<<"$(pveum user list --output-format json)" || pveum user add "$USER_ID" -comment "CMD — $USER_NOTE"
pveum acl modify / -user "$USER_ID" -role "$ROLE"
pveum user token remove "$USER_ID" "$TOKEN_NAME" >/dev/null 2>&1 || true
SECRET="$(pveum user token add "$USER_ID" "$TOKEN_NAME" --privsep 0 --comment "CMD hub" --output-format json \
  | sed -n 's/.*"value"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
[ -n "$SECRET" ] || die "Proxmox made the token but its secret could not be read"
step "token $USER_ID!$TOKEN_NAME made"

# 3. the firewall rule, once
if [ ! -f "$HOSTFW" ]; then
  printf '[RULES]\n\n' > "$HOSTFW"
fi
if ! grep -qF "$MARK" "$HOSTFW"; then
  rule="IN ACCEPT -i $IFACE -source $HUB/32 -p tcp -dport 8006 -log nolog $MARK"
  if grep -q '^\[RULES\]' "$HOSTFW"; then
    # first in the section: Proxmox reads rules top down
    awk -v r="$rule" '{print} /^\[RULES\]/ && !done {print ""; print r; done=1}' "$HOSTFW" > "$HOSTFW.cmd-tmp"
    cat "$HOSTFW.cmd-tmp" > "$HOSTFW"; rm -f "$HOSTFW.cmd-tmp"
  else
    printf '\n[RULES]\n\n%s\n' "$rule" >> "$HOSTFW"
  fi
fi
step "firewall: 8006 open to $HUB on $IFACE ($HOSTFW)"

# 4. what the agent hands over. The CA goes along so CMD verifies this node instead of trusting anyone.
umask 077
CA="$(cat /etc/pve/pve-root-ca.pem)"
json_str() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | awk 'BEGIN{ORS="\\n"} {print}' | sed 's/\\n$//'; }
printf '{"node":"%s","tokenId":"%s","secret":"%s","ca":"%s"}\n' \
  "$(json_str "$NODE")" "$(json_str "$USER_ID!$TOKEN_NAME")" "$(json_str "$SECRET")" "$(json_str "$CA")" > "$STATE/pve-platform.json"
chmod 600 "$STATE/pve-platform.json"
rm -f "$STATE/pve-platform.sent"

# the package puts the agent in /usr/bin, the installer in /usr/local/bin
AGENT="$(command -v cmd-agent || echo /usr/local/bin/cmd-agent)"
if "$AGENT" once; then
  if [ -s "$STATE/pve-platform.sent" ]; then
    echo "proxmox: CMD shows this host's guests within a minute (role $ROLE, token $USER_ID!$TOKEN_NAME, 8006 on $IFACE only; undo: cmd-agent-setup-proxmox --remove)"
  else
    echo "the agent ran, but the hand-over did not go through yet; it is retried with every snapshot (journalctl -u cmd-agent)"
  fi
else
  echo "the agent could not reach CMD now; the hand-over is retried with every snapshot"
fi
