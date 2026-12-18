#!/usr/bin/env bash
# The four systemd units, from the templates in scripts/native/units.
#
# Written on every run so that a change in the repository reaches an installed CMD, and compared before
# being replaced: an unchanged unit is left alone, so a routine update does not restart services nobody
# asked to restart.
set -euo pipefail

HOME_DIR="${1:?where CMD lives}"
USER_NAME="${2:?the account the services run as}"
RUNNER_NAME="${RUNNER_NAME:-${USER_NAME}-runner}"
SUDO="${SUDO:-}"
UNITS="$HOME_DIR/scripts/native/units"

cd "$HOME_DIR"
set -a; . ./.env; set +a

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }

say "7h. Services"
changed=0
rewritten=()
for unit in cmd-app cmd-terminal cmd-runner cmd-victoria; do
  sed -e "s|@HOME@|$HOME_DIR|g" \
      -e "s|@USER@|$USER_NAME|g" \
      -e "s|@RUNNER@|$RUNNER_NAME|g" \
      -e "s|@RETENTION@|${CMD_METRICS_RETENTION:-13}|g" \
      "$UNITS/$unit.service" > "/tmp/$unit.service.$$"
  if ! cmp -s "/tmp/$unit.service.$$" "/etc/systemd/system/$unit.service" 2>/dev/null; then
    $SUDO install -m 644 "/tmp/$unit.service.$$" "/etc/systemd/system/$unit.service"
    changed=1
    rewritten+=("$unit")
    note "wrote /etc/systemd/system/$unit.service"
  fi
  rm -f "/tmp/$unit.service.$$"
done
[[ $changed -eq 1 ]] && $SUDO systemctl daemon-reload
# A rewritten unit only takes effect when its service restarts; "enable --now" below starts what is stopped
# and leaves a running service on the old unit — the runner went on running as the old account after an update.
for unit in "${rewritten[@]}"; do
  [[ "$unit" == cmd-app ]] || $SUDO systemctl try-restart "$unit" >/dev/null 2>&1 || true
done

# Reading a service's journal is a group membership, not a privilege: with it the Logs page works
# natively, without it that page is the only thing that does not.
if ! id -nG "$USER_NAME" | tr ' ' '\n' | grep -qx systemd-journal; then
  $SUDO usermod -aG systemd-journal "$USER_NAME" 2>/dev/null \
    && note "added $USER_NAME to systemd-journal, so the Logs page can read service logs" \
    || note "could not add $USER_NAME to systemd-journal — the Logs page will say it cannot read them"
fi

$SUDO systemctl enable --now cmd-victoria cmd-terminal cmd-runner >/dev/null 2>&1 || true
# The application is restarted rather than only started: on a repeated run its build has just changed, and
# a service that is already up would otherwise go on serving the old one.
$SUDO systemctl enable cmd-app >/dev/null 2>&1 || true
$SUDO systemctl restart cmd-app

for unit in cmd-victoria cmd-terminal cmd-runner cmd-app; do
  state="$($SUDO systemctl is-active "$unit" 2>/dev/null || true)"
  note "$unit: $state"
  [[ "$state" == "active" ]] || note "  what it says: journalctl -u $unit -n 30"
done
