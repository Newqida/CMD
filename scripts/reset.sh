#!/usr/bin/env bash
# Command Center — put this machine back to before the installation.
#
#   scripts/reset.sh              take CMD off the machine: containers, volumes, /opt/command-center,
#                                 and the agent this machine reports itself with
#   scripts/reset.sh --docker     and Docker itself (packages, /var/lib/docker) — a TEST machine only:
#                                 that takes every container and image on it, CMD's or not
#   scripts/reset.sh --node-exporter   the exporter too, even when it was here before CMD
#   scripts/reset.sh --dry-run    only say what it would remove, touch nothing
#   scripts/reset.sh --yes        do not ask (for automation; say it in writing, not by default)
#
#   CMD_HOME=/somewhere scripts/reset.sh    an installation that is not in /opt/command-center
#
# This exists because an install that breaks off half way is worth retrying from zero rather than from
# whatever the failed run left behind: a container that is up with an old .env, a postgres volume whose
# password no longer matches, a /opt/command-center with half the files. Those are the states that send
# a person chasing errors that the next clean run would never have had.
#
# It DELETES the site: .env, site.json, inventory.json, the generated keys and the database volume all
# go. There is nothing to recover afterwards, so everything it found is listed before anything happens
# and it asks once. On a machine that is actually in use, back up /opt/command-center first.
#
# What it does NOT touch is everything CMD did not put there. Docker stays unless --docker is given, and
# that flag refuses on a machine with containers or volumes of its own. A native install's PostgreSQL
# and its account stay, with the commands to drop them printed instead — that server's database may be
# serving something else. An exporter CMD did not install stays. The rule is one line: remove what CMD
# added, name what it did not.
set -euo pipefail
# The path to this file, resolved before the cd: afterwards the relative path it was started with no
# longer points anywhere, which is what --help used to read.
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "$SELF")/.."
SOURCE_DIR="$PWD"

WITH_DOCKER=""; DRY=""; ASSUME_YES="${CMD_RESET_YES:-}"; WITH_NODE_EXPORTER=""
for arg in "$@"; do
  case "$arg" in
    --docker)  WITH_DOCKER=1 ;;
    --node-exporter) WITH_NODE_EXPORTER=1 ;;
    --dry-run) DRY=1 ;;
    --yes|-y)  ASSUME_YES=1 ;;
    -h|--help) sed -n '2,20p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'error: unknown option %s — see --help\n' "$arg" >&2; exit 1 ;;
  esac
done

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
# Every step goes through this, so --dry-run is the same code path as the real thing and cannot drift
# from it. Failures are not fatal here: a reset finishes and says what it could not do, because stopping
# in the middle of a teardown is what leaves a machine in the state this script is for.
run() {
  if [[ -n "$DRY" ]]; then printf '  would run: %s\n' "$*"; return 0; fi
  "$@" || { note "failed (going on): $*"; FAILED+=("$*"); return 0; }
}
FAILED=()

SUDO=""; [[ "$(id -u)" -ne 0 ]] && SUDO="sudo"
CMD_HOME="${CMD_HOME:-/opt/command-center}"
DOCKER_UP=""; command -v docker >/dev/null && docker info >/dev/null 2>&1 && DOCKER_UP=1

# --docker removes /var/lib/docker, and that is every container, image and volume on the machine — not
# only CMD's. On a test machine that is exactly what is wanted. On any machine that runs something else
# it would be an outage caused by a cleanup, so the flag refuses rather than asks: a list of names in a
# confirmation prompt is read as part of what is being removed, not as a warning.
if [[ -n "$WITH_DOCKER" && -n "$DOCKER_UP" ]]; then
  OTHER_C="$(docker ps -a --format '{{.Names}}' | grep -vE '^cc-' | tr '\n' ' ' || true)"
  OTHER_V="$(docker volume ls -q | grep -vE '_(postgres|victoria)_data$' | tr '\n' ' ' || true)"
  if [[ -n "${OTHER_C// /}" || -n "${OTHER_V// /}" ]]; then
    echo "error: --docker would take every container, image and volume on this machine, and these are not CMD's:" >&2
    [[ -n "${OTHER_C// /}" ]] && echo "  containers: $OTHER_C" >&2
    [[ -n "${OTHER_V// /}" ]] && echo "  volumes:    $OTHER_V" >&2
    die "run it without --docker: CMD goes, Docker and everything else on it stay"
  fi
fi

# ── What is here ───────────────────────────────────────────────────────────────────────────────────
# Named one by one rather than removed blind: the list is the only chance to notice that this is the
# wrong machine, or that /opt/command-center holds a site somebody still wants.
say "This would be removed"
FOUND=""
CONTAINERS=""; VOLUMES=""
if [[ -n "$DOCKER_UP" ]]; then
  # By name, not by compose project: a half-finished install may have containers with no project left,
  # and `compose down` in a folder that is already gone finds nothing to stop.
  CONTAINERS="$(docker ps -aq --filter 'name=^cc-' | tr '\n' ' ')"
  # `|| true` is not decoration: grep that matches nothing exits 1, pipefail carries that out of the
  # pipeline and set -e kills the script on the assignment. On a machine with no volumes — which is
  # every second run of a teardown — this printed the heading and nothing else, and exited 1.
  VOLUMES="$(docker volume ls -q | grep -E '_(postgres|victoria)_data$' | tr '\n' ' ' || true)"
  [[ -n "${CONTAINERS// /}" ]] && { note "containers: $(docker ps -a --filter 'name=^cc-' --format '{{.Names}}' | tr '\n' ' ')"; FOUND=1; }
  [[ -n "${VOLUMES// /}" ]] && { note "volumes (the database and the metrics): $VOLUMES"; FOUND=1; }
  # The images, which a teardown used to leave behind: 1.7 GB of CMD on a machine said to be as it was.
  # Two kinds — what compose built here (its project name is the installation folder's name) and what a
  # package install pulled (CMD_IMAGE_PREFIX in .env). Base images of other projects — postgres, nginx,
  # victoria-metrics — are nobody's to take: this removes what CMD added and names what it did not.
  PROJ="$(basename "$CMD_HOME")"
  # \042 and \047 are the quote characters, spelled in octal so that this line needs none of its own.
  IMG_PREFIX="$(sed -n 's/^CMD_IMAGE_PREFIX=//p' "$CMD_HOME/.env" 2>/dev/null | tail -1 | tr -d '\042\047')"
  IMAGES=""
  while read -r img; do
    case "$img" in
      "$PROJ"-app:*|"$PROJ"-vpn:*|"$PROJ"-runner:*|"$PROJ"-terminal:*) IMAGES="$IMAGES $img" ;;
      *) [[ -n "$IMG_PREFIX" && "$img" == "$IMG_PREFIX"-*:* ]] && IMAGES="$IMAGES $img" ;;
    esac
  done < <(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null)
  [[ -n "${IMAGES// /}" ]] && { note "the images CMD built or pulled here: $IMAGES"; FOUND=1; }
elif command -v docker >/dev/null; then
  note "docker does not answer, so its containers and volumes cannot be removed from here"
fi
if [[ -e "$CMD_HOME" ]]; then
  note "the installation: $CMD_HOME$([[ -e "$CMD_HOME/.env" ]] && echo ' — with its .env, keys and site files')"
  FOUND=1
fi
# The machine CMD runs on is enrolled into its own CMD, so it carries an agent like any other server.
# Removing CMD and leaving the agent behind is what makes the next test run report into nothing.
AGENT_HERE=""
for probe in /usr/local/bin/cmd-agent /usr/bin/cmd-agent /opt/cmd-agent /etc/systemd/system/cmd-agent.service; do
  [[ -e "$probe" ]] && { AGENT_HERE=1; break; }
done
[[ -n "$AGENT_HERE" ]] && { note "the agent this machine reports itself with (agent/cleanup.sh says exactly what)"; FOUND=1; }

# A native install's own units — cmd-app, cmd-runner, cmd-terminal, cmd-victoria. The agent's units start
# with the same three letters and are not this installation: they belong to cleanup.sh above.
NATIVE_UNITS="$(cd /etc/systemd/system 2>/dev/null && ls cmd-*.service 2>/dev/null \
  | grep -vE '^cmd-(agent.*|vmagent|ipmi-exporter|smartctl-exporter)\.service$' | tr '\n' ' ' || true)"
[[ -n "${NATIVE_UNITS// /}" ]] && { note "native services: $NATIVE_UNITS"; FOUND=1; }
if [[ -n "$WITH_DOCKER" ]]; then
  note "Docker itself: its packages, /var/lib/docker, /var/lib/containerd, /etc/docker, ~/.docker"
  FOUND=1
fi
[[ -z "$FOUND" ]] && { note "nothing — this machine has no CMD installation"; [[ -z "$WITH_DOCKER" ]] && exit 0; }
note "kept: this folder ($SOURCE_DIR), and everything else on the machine"

if [[ -z "$DRY" && -z "$ASSUME_YES" ]]; then
  [[ -t 0 ]] || die "nobody is there to answer. Run it in a terminal, or pass --yes"
  read -r -p $'\n  Remove all of it? This cannot be undone. [y/N] ' answer || answer=""
  [[ "$answer" =~ ^[YyДд] ]] || die "nothing was removed"
fi

# ── CMD ────────────────────────────────────────────────────────────────────────────────────────────
say "Removing CMD"
if [[ -n "$DOCKER_UP" ]]; then
  # compose first, where there is still a folder to run it in: it takes the networks with it, which
  # removing containers by name does not.
  if [[ -e "$CMD_HOME/docker-compose.yml" ]]; then
    ( cd "$CMD_HOME" && run $SUDO docker compose down -v --remove-orphans )
  fi
  [[ -n "${CONTAINERS// /}" ]] && run docker rm -f $CONTAINERS
  # Re-read: compose down has taken most of them already, and `volume rm` on a name that is gone is an error.
  LEFT="$(docker volume ls -q | grep -E '_(postgres|victoria)_data$' | tr '\n' ' ' || true)"
  [[ -n "${LEFT// /}" ]] && run docker volume rm $LEFT
  # The same re-read for the networks, and for one more reason: their real names carry the compose
  # project prefix (command-center_cc-network), so removing the bare names found nothing to remove and
  # reported a failure at the end of a teardown that had in fact worked.
  LEFT="$(docker network ls --format '{{.Name}}' | grep -E '(^|_)cc-(network|docker)$' | tr '\n' ' ' || true)"
  [[ -n "${LEFT// /}" ]] && run docker network rm $LEFT
  # Last, because an image cannot go while a container still holds it.
  [[ -n "${IMAGES// /}" ]] && run docker rmi $IMAGES
fi

if [[ -n "$AGENT_HERE" ]]; then
  # One teardown for the agent, wherever it runs: the same script goes to the other servers, so a second
  # copy of the same removal here would be a second thing to keep right.
  if [[ -x "$SOURCE_DIR/agent/cleanup.sh" ]]; then
    CLEANUP_ARGS=(--yes)
    [[ -n "$DRY" ]] && CLEANUP_ARGS+=(--dry-run)
    [[ -n "$WITH_NODE_EXPORTER" ]] && CLEANUP_ARGS+=(--node-exporter)
    "$SOURCE_DIR/agent/cleanup.sh" "${CLEANUP_ARGS[@]}" || { note "the agent could not be removed"; FAILED+=("agent/cleanup.sh"); }
  else
    note "agent/cleanup.sh is missing from this tree — remove the agent with it, or with /opt/cmd-agent/install.sh --uninstall"
  fi
fi

if [[ -n "${NATIVE_UNITS// /}" ]]; then
  for unit in $NATIVE_UNITS; do run $SUDO systemctl disable --now "$unit"; done
  for unit in $NATIVE_UNITS; do run $SUDO rm -f "/etc/systemd/system/$unit"; done
  run $SUDO systemctl daemon-reload
  # The database and the account the services ran as are left alone on purpose: PostgreSQL may be
  # serving something else on this machine, and dropping a role is not a thing to do unasked.
  note "the PostgreSQL database 'cmd' and the account 'cmd' are still there — to drop them:"
  note "  sudo -u postgres dropdb cmd && sudo -u postgres dropuser cmd && sudo userdel cmd"
fi

# the ports install.sh kept out of the range for outgoing connections
[[ -e /etc/sysctl.d/90-cmd-ports.conf ]] && run $SUDO rm -f /etc/sysctl.d/90-cmd-ports.conf

if [[ -e "$CMD_HOME" ]]; then
  [[ "$CMD_HOME" == "/" || "$CMD_HOME" != /* ]] && die "refusing to remove \"$CMD_HOME\""
  # The script may be running from inside the folder it is about to remove (the copy in /opt), and a
  # shell whose working directory no longer exists breaks in confusing ways further down.
  cd /
  run $SUDO rm -rf "$CMD_HOME"
fi

# ── Docker ─────────────────────────────────────────────────────────────────────────────────────────
if [[ -n "$WITH_DOCKER" ]]; then
  say "Removing Docker"
  for unit in docker.socket docker containerd; do
    command -v systemctl >/dev/null && systemctl cat "$unit" >/dev/null 2>&1 && run $SUDO systemctl disable --now "$unit"
  done

  # The packages: whichever of them this machine actually has. Asking the manager first keeps the
  # command from failing over a name this distribution never used, and keeps runc and containerd (the
  # plain ones, which other things use) out of it.
  if command -v apt-get >/dev/null; then
    PKGS=""
    for p in docker-ce docker-ce-cli docker-ce-rootless-extras docker-buildx-plugin docker-compose-plugin \
             docker-compose-v2 docker-compose docker.io containerd.io; do
      dpkg -s "$p" >/dev/null 2>&1 && PKGS+=" $p"
    done
    if [[ -n "${PKGS// /}" ]]; then
      note "packages:$PKGS"
      run $SUDO apt-get purge -y $PKGS
      run $SUDO apt-get autoremove -y --purge
    else
      note "no docker packages are installed"
    fi
  elif command -v dnf >/dev/null || command -v yum >/dev/null; then
    MGR="$(command -v dnf >/dev/null && echo dnf || echo yum)"
    run $SUDO "$MGR" remove -y docker-ce docker-ce-cli docker-compose-plugin containerd.io docker
  elif command -v pacman >/dev/null; then
    run $SUDO pacman -Rns --noconfirm docker docker-compose containerd
  elif command -v zypper >/dev/null; then
    run $SUDO zypper --non-interactive remove docker docker-compose containerd
  elif command -v apk >/dev/null; then
    run $SUDO apk del docker docker-cli-compose containerd
  else
    note "this machine's package manager is not one I know how to drive — remove the docker packages by hand"
  fi

  # The overlay filesystems from the last run stay mounted after the engine goes, and that is exactly
  # where `rm -rf /var/lib/docker` stops with "Device or resource busy" and leaves half a tree behind.
  # Deepest path first, so a mount inside a mount comes off before the one it sits in.
  for dir in /var/lib/docker /var/lib/containerd; do
    while read -r mp; do
      [[ -z "$mp" ]] && continue
      if [[ -n "$DRY" ]]; then note "would unmount $mp"; continue; fi
      note "unmounting $mp"
      # Lazy as a fallback: the mount goes when the last user of it lets go, which is enough for the
      # removal below, and better than stopping the whole teardown over one busy overlay.
      $SUDO umount "$mp" 2>/dev/null || $SUDO umount -l "$mp" 2>/dev/null \
        || { note "could not unmount $mp"; FAILED+=("umount $mp"); }
    done < <(awk -v d="$dir" 'index($2, d) == 1 { print length($2), $2 }' /proc/self/mounts | sort -rn | cut -d' ' -f2-)
  done

  for path in /var/lib/docker /var/lib/containerd /etc/docker /var/run/docker.sock /etc/apparmor.d/docker; do
    [[ -e "$path" ]] && run $SUDO rm -rf "$path"
  done
  [[ -e "$HOME/.docker" ]] && run rm -rf "$HOME/.docker"
  # The 'docker' group is left in place: it holds no data, and removing it would quietly take the
  # membership of every account that has it — including this one — for the next install to redo.
fi

# ── Where this leaves the machine ──────────────────────────────────────────────────────────────────
if [[ -n "$DRY" ]]; then
  say "Nothing was touched (--dry-run)"
  exit 0
fi
if [[ ${#FAILED[@]} -gt 0 ]]; then
  say "Done, with ${#FAILED[@]} step(s) that did not go through"
  for f in "${FAILED[@]}"; do note "$f"; done
  note "look at those before installing again — a leftover is what the next run would trip over"
else
  say "Done — this machine is as it was before the installation"
fi
if [[ -n "$WITH_DOCKER" ]]; then
  note "Docker is gone, so the next ./install.sh will offer to install it (engine and compose)"
fi
note "install again: cd $SOURCE_DIR && ./install.sh"
