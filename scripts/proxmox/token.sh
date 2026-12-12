#!/usr/bin/env bash
# A read-only token for CMD to read this Proxmox with. Run on the Proxmox node, as root.
#
#   eval "$(bash scripts/proxmox/token.sh --env)"    PROXMOX_TOKEN_ID and PROXMOX_TOKEN_SECRET
#   bash scripts/proxmox/token.sh                    the same two values, as "<id><tab><secret>"
#
# Standing on the hypervisor as root, this is two commands; through the web UI it is a trip into
# Datacenter → Permissions → API Tokens and a secret copied by hand. The token is named, so it can be
# taken away again in one command, and it holds the PVEAuditor role — enough to read the node, its guests
# and its backups, and not enough to change anything.
#
#   pveum user token remove cmd@pve cmd      take it away
#   CMD_PVE_USER=… CMD_PVE_TOKEN=…           other names
#
# An existing token of the same name is replaced: Proxmox shows a token's secret once, at creation, so a
# token whose secret nobody has is of no use to anyone.
set -euo pipefail

USER_ID="${CMD_PVE_USER:-cmd@pve}"
TOKEN_NAME="${CMD_PVE_TOKEN_NAME:-cmd}"
ROLE="${CMD_PVE_ROLE:-PVEAuditor}"

command -v pveum >/dev/null || { echo "this runs on a Proxmox VE node (pveum is not here)" >&2; exit 1; }
[[ "$(id -u)" -eq 0 ]] || { echo "run this as root: creating a token needs it" >&2; exit 1; }

if ! pveum user list --output-format json 2>/dev/null | grep -q "\"$USER_ID\""; then
  pveum user add "$USER_ID" --comment 'Command Center, read-only' >&2
fi
pveum acl modify / --users "$USER_ID" --roles "$ROLE" >&2
pveum user token remove "$USER_ID" "$TOKEN_NAME" >/dev/null 2>&1 || true
SECRET="$(pveum user token add "$USER_ID" "$TOKEN_NAME" --privsep 0 --output-format json \
          | sed -n 's/.*"value" *: *"\([^"]*\)".*/\1/p' | head -1)"
[[ -n "$SECRET" ]] || { echo "Proxmox created the token but gave no secret back" >&2; exit 1; }

if [[ "${1:-}" == "--env" ]]; then
  printf 'PROXMOX_TOKEN_ID=%s\nPROXMOX_TOKEN_SECRET=%s\n' "$USER_ID!$TOKEN_NAME" "$SECRET"
else
  printf '%s\t%s\n' "$USER_ID!$TOKEN_NAME" "$SECRET"
fi
echo "token $USER_ID!$TOKEN_NAME created ($ROLE, read-only on /); remove it with: pveum user token remove $USER_ID $TOKEN_NAME" >&2
