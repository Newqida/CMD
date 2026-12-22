#!/usr/bin/env bash
# Command Center — installation on a new site and re-configuration.
#
#   ./install.sh            wizard: asks for addresses and tokens, detects the hardware and modules itself (scripts/discover.py),
#                           creates .env, site.json, inventory.json,
#                           docker-compose.override.yml, SSH keys and starts the containers
#   ./install.sh --check    only check an existing site (scripts/check-site.py)
#   ./install.sh --no-start prepare the files, do not start the containers
#   ./install.sh --update   bring an installation to the code in this folder; its settings and data stay
#   --verbose               show every step and the image build
#   ./install.sh --here     install in this folder instead of /opt/command-center (development,
#                           or a second CMD beside the first — give it its own CMD_PORT)
#
# Existing files are NOT overwritten: .env, site.json and keys are created only if missing.
#
# Nothing outside this machine is required. CMD runs with no virtualisation platform at all: servers
# report themselves through the agent (agent/, Settings → Agents), and Proxmox is one source among
# them, asked for only if you have it. Answer "none" to the first question and add a source later.
#
# Non-interactive (for automation): pass the answers as environment variables and CMD_NONINTERACTIVE=1 —
#   ADMIN_USERNAME ADMIN_PASSWORD PROMETHEUS_URL and, for a Proxmox site,
#   (CMD_INSTALL_DEPS=1 also lets it install missing packages — docker, python3, openssl, ssh — itself)
#   PROXMOX_HOST PROXMOX_NODE PROXMOX_TOKEN_ID PROXMOX_TOKEN_SECRET (PROXMOX_HOST alone switches
#   CMD_SOURCE to proxmox); optionally PROXMOX_PORT LOKI_URL ALERTMANAGER_URL NEXTAUTH_URL CMD_PORT
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
ROOT="$PWD"
# --here may come in any order, and it is not a mode but a decision about where CMD ends up.
# --update is the same: it says what to do about an installation that is already there.
MODE=""; STAY_HERE=""; UPDATE=""; PASSTHROUGH=()
# --native installs CMD as systemd services instead of containers, for a machine that has no Docker and
# is not getting any (INSTALL.md, "CMD without Docker"). Everything up to the last step is the same:
# the same questions, the same .env, the same keys — only what runs the thing differs.
NATIVE="${CMD_NATIVE:-}"
for arg in "$@"; do
  case "$arg" in
    --here) STAY_HERE=1 ;;
    --update) UPDATE=1 ;;
    --verbose) export CMD_VERBOSE=1 ;;
    --native) NATIVE=1; PASSTHROUGH+=("$arg") ;;
    *) [[ -z "$MODE" ]] && MODE="$arg"; PASSTHROUGH+=("$arg") ;;
  esac
done

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
# What is already as it should be is news on a first install and noise on every update after it: an update says
# only what it changed and what went wrong. --verbose shows all of it, the image build included.
[[ -n "${CMD_UPDATING:-}" ]] && UPDATE=1
VERBOSE="${CMD_VERBOSE:-}"
step() { [[ -n "$UPDATE" && -z "$VERBOSE" ]] || say "$@"; }
# written and made along the way — only with --verbose
detail() { [[ -z "$VERBOSE" ]] || note "$@"; }
same() { [[ -n "$UPDATE" && -z "$VERBOSE" ]] || note "$@"; }
# quietly "what is being done" command… — its output goes to a file, and is shown when it fails
quietly() {
  local what="$1" log code=0; shift
  if [[ -n "$VERBOSE" ]]; then "$@"; return; fi
  log="$(mktemp)"; printf '  %s' "$what"
  "$@" >"$log" 2>&1 </dev/null & local pid=$!
  # a background command does not hear Ctrl-C by itself
  trap 'kill "$pid" 2>/dev/null; exit 130' INT TERM
  while kill -0 "$pid" 2>/dev/null; do printf '.'; sleep 2; done
  trap - INT TERM
  wait "$pid" || code=$?
  if [[ $code -eq 0 ]]; then echo " done"; rm -f "$log"
  else echo " FAILED"; tail -40 "$log" >&2; printf '  the whole output: %s\n' "$log" >&2; fi
  return $code
}
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

if [[ "$MODE" == "--check" ]]; then exec python3 scripts/check-site.py; fi

# What this run writes. If the install breaks off — an error, or Ctrl-C in the middle of the questions —
# these files are removed again: half-given answers must not silently become the site's configuration, and
# the next run has to ask everything anew. Files that were already there are never touched.
# The trap is disarmed before the containers start: from that moment the secrets in .env are the ones the
# database volume was created with, and deleting .env would lock the site out of its own database.
CREATED=()
on_exit() {
  local code=$?
  trap - EXIT INT TERM
  if [[ $code -ne 0 && ${#CREATED[@]} -gt 0 ]]; then
    rm -f "${CREATED[@]}"
    printf '\n\033[1mThe installation did not finish\033[0m\n'
    note "removed what this run had written: ${CREATED[*]}"
    note "your answers were not kept — run ./install.sh again and give them anew"
  fi
  exit $code
}
trap on_exit EXIT
trap 'exit 130' INT TERM

# ── The standard place on disk ─────────────────────────────────────────────────────────────────────
# CMD lives in /opt/command-center, wherever the repository happened to be cloned. One path means that a
# backup script, a support instruction or a question on the phone can name it and be right. The tree is
# copied there and the install carries on from inside it; .git and build output stay behind, because what
# is installed is the thing that runs, not the thing it was developed in.
#
#   CMD_HOME=/somewhere   put it elsewhere (an absolute path)
#   ./install.sh --here   do not move at all — for development, and for a second CMD beside the first
#
# An existing installation is never written over: if the target already has an .env, this stops and says
# so. That .env is the one its database volume was created with, and a fresh one would lock the site out
# of its own data.
CMD_HOME="${CMD_HOME:-/opt/command-center}"
RELOC_SUDO=""; [[ "$(id -u)" -ne 0 ]] && RELOC_SUDO="sudo"
if [[ -z "$STAY_HERE" && -z "${CMD_RELOCATED:-}" && "$ROOT" != "$CMD_HOME" ]]; then
  [[ "$CMD_HOME" = /* ]] || die "CMD_HOME must be an absolute path, not \"$CMD_HOME\""
  # An installation that is already there is updated, not written over. The two are different acts and
  # it is worth saying which this is: an update replaces the code and leaves the site alone, and the copy
  # below is already incapable of doing anything else — .env, the site files, the keys and data/ are
  # excluded from it. What was missing was the road, not the safety: the refusal that used to stand here
  # left no way at all to bring a new version to a running CMD, while the documentation said to pull and
  # run it again — and the installation has no .git to pull into, by design.
  if [[ -e "$CMD_HOME/.env" ]]; then
    if [[ -z "$UPDATE" ]]; then
      printf '\n\033[1mCMD is already installed in %s\033[0m\n' "$CMD_HOME"
      note "updating it means: this code copied there, the images rebuilt, the site restarted (about a minute)"
      note "left untouched: .env, the site files, the generated keys, the database, and what the agents sent"
      if [[ "${CMD_NONINTERACTIVE:-}" == "1" || ! -t 0 ]]; then
        note "nothing here was touched. To update it: ./install.sh --update"
        note "to run a second CMD from this folder instead: ./install.sh --here (give it its own CMD_PORT)"
        exit 1
      fi
      read -r -p $'\n  Update it from this folder? [y/N] ' answer || answer=""
      [[ "$answer" =~ ^[YyДд] ]] || die "nothing was touched. A second CMD beside it: ./install.sh --here"
    fi
    UPDATE=1
  fi
  if [[ -n "$UPDATE" ]]; then say "Updating $CMD_HOME"; export CMD_UPDATING=1; else say "0. Moving into $CMD_HOME"; fi
  $RELOC_SUDO mkdir -p "$CMD_HOME" || die "cannot create $CMD_HOME"
  # tar, not cp -r: it copies permissions and symlinks as they are, and takes the exclusions in one place
  # What travels is CMD itself. What stays behind is the build output, and anything that makes a folder a
  # particular site — .env, the site files, the generated keys, the data folder. Those are written fresh
  # in the new place, from the answers given to this run; copying them would hand the new installation
  # another site's secrets, and would quietly ignore every answer just given.
  tar -cf - --exclude=./.git --exclude=./node_modules --exclude=./app/node_modules --exclude=./app/.next \
            --exclude=./agent/dist --exclude=./.next \
            --exclude=./.env --exclude=./site.json --exclude=./inventory.json \
            --exclude=./docker-compose.override.yml --exclude=./ansible-inventory.yml --exclude=./data \
            --exclude=./terminal-keys --exclude=./firewall-key --exclude=./host-shutdown-key \
            . | $RELOC_SUDO tar -xf - -C "$CMD_HOME" \
    || die "could not copy the tree into $CMD_HOME"
  # tar adds and replaces, it never takes away: what the new version dropped goes here
  if [[ -n "$UPDATE" ]]; then
    DROPPED="$($RELOC_SUDO bash "$ROOT/scripts/drop-removed.sh" "$ROOT" "$CMD_HOME")" || die "could not remove the files of the old version from $CMD_HOME"
    [[ -z "$DROPPED" ]] || note "removed, no longer part of CMD: $(printf '%s' "$DROPPED" | tr '\n' ' ')"
  fi
  # The code becomes the user's; what the site keeps is left with whoever owns it. A blanket chown -R here
  # used to take data/vpn from root (scripts/vpn.sh) and its peers/ from the application's uid on every
  # --update: the running tunnel carried on, and the next restart of cc-vpn found keys it may not read
  # (cap_drop ALL) — the tunnel down, and new agents unable to get a peer.
  $RELOC_SUDO find "$CMD_HOME" \( -path "$CMD_HOME/data" -o -path "$CMD_HOME/terminal-keys" \
      -o -path "$CMD_HOME/firewall-key" -o -path "$CMD_HOME/host-shutdown-key" \) -prune \
      -o -exec chown -h "$(id -u):$(id -g)" {} +
  if [[ -n "$UPDATE" ]]; then
    note "code copied; settings, keys and data left as they were"
  else
    note "copied; from here on the installation is $CMD_HOME, and this folder is only its source"
  fi
  cd "$CMD_HOME"
  ROOT="$PWD"
  export CMD_RELOCATED=1
  exec bash "$CMD_HOME/install.sh" ${PASSTHROUGH[@]+"${PASSTHROUGH[@]}"}
fi

step "1. Checking the environment"

# A Proxmox node is the one machine where the default road is the wrong one. Proxmox does not support
# Docker on the host — it shares the kernel with the guests, and a broken docker there is a broken
# hypervisor — so the two roads here are a container of CMD's own, or the services road on the host.
# This is a question, not a refusal: the machine belongs to the person in front of it.
ON_PVE=""; command -v pveversion >/dev/null 2>&1 && ON_PVE=1
if [[ -n "$ON_PVE" && -z "$NATIVE" ]]; then
  note "this is a Proxmox node, and Proxmox does not support Docker on the host"
  note "  a container of its own:  bash scripts/proxmox/create-ct.sh   (recommended)"
  note "  on the host, no Docker:  ./install.sh --native"
  if [[ "${CMD_NONINTERACTIVE:-}" == "1" ]]; then
    note "carrying on with Docker here, because that is what this run was told to do"
  else
    read -r -p "  install with Docker on this host anyway? [y/N] " answer || answer=""
    [[ "$answer" =~ ^[YyДд] ]] || die "nothing was changed. Take one of the two roads above"
  fi
fi

# Three folders and the key folders must belong to uid 1001 — the unprivileged user inside the containers.
# Only root can give them away, so a normal user installs CMD through sudo; everything else runs as the user.
SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  command -v sudo >/dev/null || die "run this as root, or install sudo: the key folders must be owned by uid 1001, the user inside the containers"
  SUDO="sudo"
  sudo -n true 2>/dev/null || note "sudo will ask for your password: the key folders have to be given to uid 1001"
fi

# A fresh machine has none of this, and that is the normal case rather than a mistake — so a missing tool
# is an offer to install it, not a door closed in your face. What is missing is named in one list, with the
# one command that would fix all of it, and that command is shown before it runs: an installer that silently
# changes the packages on a machine is worse than one that stops.
pkg_manager() {
  for m in apt-get dnf yum pacman zypper apk brew; do command -v "$m" >/dev/null && { echo "$m"; return; }; done
}
# Does this manager know such a package? Guessing a name per distribution ages badly — Ubuntu calls the
# compose plugin docker-compose-v2, Debian ships plain docker-compose, Docker's own repository
# docker-compose-plugin — so the candidates are tried against the machine in front of us instead.
pkg_exists() {
  local mgr="$1" pkg="$2"
  case "$mgr" in
    apt-get) apt-cache show "$pkg" >/dev/null 2>&1 ;;
    dnf|yum) $mgr info "$pkg" >/dev/null 2>&1 ;;
    pacman)  pacman -Si "$pkg" >/dev/null 2>&1 ;;
    zypper)  zypper --non-interactive search -x "$pkg" >/dev/null 2>&1 ;;
    apk)     apk info "$pkg" >/dev/null 2>&1 || apk search -x "$pkg" 2>/dev/null | grep -q . ;;
    brew)    brew info --formula "$pkg" >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}
first_available() {
  local mgr="$1"; shift
  for pkg in "$@"; do pkg_exists "$mgr" "$pkg" && { echo "$pkg"; return; }; done
}
# package names differ per distribution; the candidates are in the order we would rather have them
packages_for() {
  local mgr="$1" tool="$2"
  case "$tool" in
    # Homebrew has no Docker engine to install — only the CLI, which would leave a machine that has the
    # command and nothing to answer it. On a Mac the engine is Docker Desktop or Colima, and the guard
    # below says so instead.
    docker)     [[ "$mgr" == brew ]] && return
                local cands=(docker.io docker-ce moby-engine docker)
                # If Docker's own repository is already in use its CLI is here as docker-ce-cli, and its
                # engine is docker-ce — docker.io conflicts with that CLI and apt would rip it out first.
                [[ "$mgr" == apt-get ]] && dpkg -s docker-ce-cli >/dev/null 2>&1 && cands=(docker-ce docker.io moby-engine docker)
                echo "$(first_available "$mgr" "${cands[@]}") $(packages_for "$mgr" compose)" ;;
    compose)    first_available "$mgr" docker-compose-v2 docker-compose-plugin docker-cli-compose docker-compose ;;
    python3)    first_available "$mgr" python3 python ;;
    openssl)    [[ "$mgr" == brew ]] && { echo "openssl@3"; return; }; echo "openssl" ;;
    ssh-keygen) first_available "$mgr" openssh-client openssh openssh-clients ;;
  esac
}
install_command() {
  local mgr="$1" as="${SUDO:+$SUDO }"; shift   # as root the command is printed without a stray "sudo "
  case "$mgr" in
    apt-get) echo "${as}apt-get update && ${as}apt-get install -y $*" ;;
    dnf|yum) echo "${as}$mgr install -y $*" ;;
    pacman)  echo "${as}pacman -Sy --needed --noconfirm $*" ;;
    zypper)  echo "${as}zypper install -y $*" ;;
    apk)     echo "${as}apk add $*" ;;
    # Homebrew refuses to run as root, and it is right to: it installs into a prefix the person owns.
    brew)    echo "brew install $*" ;;
  esac
}
# The same command, run rather than printed: the words stay words, so nothing in them is read as shell a
# second time — install_command's string is for the eye only. (It used to go through eval, under sudo.)
# ${as[@]+...}: an empty array under set -u is an error in the bash 3.2 that macOS ships.
run_install() {
  local mgr="$1"; shift
  local as=(); [[ -n "$SUDO" ]] && as=("$SUDO")
  case "$mgr" in
    apt-get) ${as[@]+"${as[@]}"} apt-get update && ${as[@]+"${as[@]}"} apt-get install -y "$@" ;;
    dnf|yum) ${as[@]+"${as[@]}"} "$mgr" install -y "$@" ;;
    pacman)  ${as[@]+"${as[@]}"} pacman -Sy --needed --noconfirm "$@" ;;
    zypper)  ${as[@]+"${as[@]}"} zypper install -y "$@" ;;
    apk)     ${as[@]+"${as[@]}"} apk add "$@" ;;
    brew)    brew install "$@" ;;
    *)       return 1 ;;
  esac
}
# yes/no with a default of yes; in non-interactive mode nothing is installed behind anyone's back
confirm() {
  local q="$1" answer=""
  # automation says yes in advance, once, in writing — never by default
  [[ "${CMD_INSTALL_DEPS:-}" == "1" ]] && { note "$q — yes (CMD_INSTALL_DEPS=1)"; return 0; }
  [[ "${CMD_NONINTERACTIVE:-}" == "1" ]] && return 1
  [[ -t 0 ]] || return 1
  read -r -p "  $q [Y/n] " answer || return 1
  [[ -z "$answer" || "$answer" =~ ^[YyДд] ]]
}

# `docker` on PATH is only the client. Docker's own repository ships it as its own package
# (docker-ce-cli), so removing the engine — a purge of docker-ce, or docker.io swapped out — leaves the
# command behind with nothing to answer it. That has to be caught here, where packages are still being
# installed, and not later as "the daemon does not answer": systemctl cannot start a unit that no
# package put on the machine, and the message would send someone to fix a service that does not exist.
engine_missing() {
  # On macOS the engine lives in a VM (Docker Desktop, Colima) and there is no dockerd to find; the
  # Darwin guard below says so in its own words.
  [[ "$(uname -s)" == "Linux" ]] || return 1
  docker info >/dev/null 2>&1 && return 1                                # something answers: rootless, remote or plain
  [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]] && return 1    # pointed at another machine: not ours to install
  command -v dockerd >/dev/null && return 1                              # installed, just not running — the daemon check has it
  return 0
}

MISSING=()
# Without Docker the tools are different ones, and the rest of this section — offering to install what is
# missing, in one command, shown first — is the same either way.
NEED=(docker python3 openssl ssh-keygen)
[[ -n "$NATIVE" ]] && NEED=(python3 openssl ssh-keygen curl tar systemctl)
for c in "${NEED[@]}"; do command -v "$c" >/dev/null || MISSING+=("$c"); done
if [[ -z "$NATIVE" ]] && command -v docker >/dev/null && engine_missing; then
  note "the docker client is here, but the engine behind it is not"
  MISSING+=("docker")
fi
if [[ -z "$NATIVE" ]] && command -v docker >/dev/null && ! docker compose version >/dev/null 2>&1; then MISSING+=("compose"); fi

if [[ ${#MISSING[@]} -gt 0 ]]; then
  note "missing: ${MISSING[*]}"
  MGR="$(pkg_manager)"
  PKGS=""
  if [[ -n "$MGR" ]]; then
    for tool in "${MISSING[@]}"; do PKGS+=" $(packages_for "$MGR" "$tool")"; done
    PKGS="$(echo "$PKGS" | tr ' ' '\n' | awk 'NF && !seen[$0]++' | tr '\n' ' ')"
  fi
  # On a Mac the one thing that cannot be installed from here is the Docker engine itself.
  if [[ "$(uname -s)" == "Darwin" ]] && printf '%s\n' "${MISSING[@]}" | grep -qx docker; then
    note "CMD runs in Docker, and macOS needs one of these — they are not something this script can install:"
    note "  Docker Desktop:  https://www.docker.com/products/docker-desktop/"
    note "  or Colima:       brew install colima docker docker-compose && colima start --cpu 2 --memory 4"
    die "install one of them, start it, and run ./install.sh again"
  fi
  if [[ -z "$MGR" || -z "${PKGS// /}" ]]; then
    die "install them and run ./install.sh again — this machine's package manager is not one I know how to drive"
  fi
  CMDLINE="$(install_command "$MGR" $PKGS)"
  note "this would install them:"
  note "  $CMDLINE"
  if confirm "install the missing packages now?"; then
    # shellcheck disable=SC2086  # $PKGS is a list of package names, split on purpose
    run_install "$MGR" $PKGS || die "the packages could not be installed — install them by hand and run ./install.sh again"
    STILL=()
    for c in "${NEED[@]}"; do command -v "$c" >/dev/null || STILL+=("$c"); done
    [[ -z "$NATIVE" ]] && command -v docker >/dev/null && engine_missing && STILL+=("the docker engine (dockerd)")
    [[ -z "$NATIVE" ]] && command -v docker >/dev/null && ! docker compose version >/dev/null 2>&1 && STILL+=("the docker compose v2 plugin")
    if [[ ${#STILL[@]} -gt 0 ]]; then
      die "still missing after the install: ${STILL[*]}. On some distributions Docker comes from Docker's own repository — see https://docs.docker.com/engine/install/"
    fi
    note "installed: $PKGS"
  else
    die "nothing was installed. Run the command above, then ./install.sh again (CMD_INSTALL_DEPS=1 lets this script do it)"
  fi
fi

# Everything from here to the end of this section is about Docker, and a native install has none of it.
# What it does need instead — an account for the services, PostgreSQL, nginx, a Node runtime — is step 7's
# business (scripts/native/bring-up.sh), because none of it is worth installing before the questions are
# answered and the install is going ahead.
if [[ -n "$NATIVE" ]]; then
  [[ "$(uname -s)" == "Linux" ]] || die "--native installs systemd services, so it needs Linux. On macOS and Windows CMD runs in Docker — INSTALL.md"
  [[ -d /run/systemd/system ]] || die "--native needs systemd (this machine is not running it). With Docker instead: ./install.sh"
  # The account the services run as. It exists before step 3, because that step gives it the key folders.
  CMD_SERVICE_USER="${CMD_SERVICE_USER:-cmd}"
  if ! id -u "$CMD_SERVICE_USER" >/dev/null 2>&1; then
    $SUDO useradd --system --home-dir "$CMD_HOME" --shell /usr/sbin/nologin "$CMD_SERVICE_USER" 2>/dev/null \
      || $SUDO useradd --system --home-dir "$CMD_HOME" --shell /sbin/nologin "$CMD_SERVICE_USER" \
      || die "could not create the account $CMD_SERVICE_USER — make it by hand and run this again"
    note "created the account the services run as: $CMD_SERVICE_USER"
  fi
  OWNER="$(id -u "$CMD_SERVICE_USER"):$(id -g "$CMD_SERVICE_USER")"
  note "python3, openssl, ssh-keygen, curl, systemd — present; services will run as $CMD_SERVICE_USER"
fi

# Debian installs compose v2 as a plain /usr/bin/docker-compose rather than as a CLI plugin, and then
# `docker compose` — which CMD, its scripts and its documentation all use — does not exist. The plugin
# folder is Docker's own documented mechanism, so the link is offered rather than a distribution lectured.
if [[ -z "$NATIVE" ]] && ! docker compose version >/dev/null 2>&1 && command -v docker-compose >/dev/null; then
  if docker-compose version 2>/dev/null | grep -qE 'v?2\.'; then
    PLUGIN_DIR=/usr/libexec/docker/cli-plugins
    note "this machine has compose v2 as 'docker-compose', but not as 'docker compose'"
    if confirm "link it in ($PLUGIN_DIR/docker-compose)?"; then
      $SUDO mkdir -p "$PLUGIN_DIR" && $SUDO ln -sf "$(command -v docker-compose)" "$PLUGIN_DIR/docker-compose"
    fi
  fi
fi
[[ -n "$NATIVE" ]] || docker compose version >/dev/null 2>&1 || die "the docker compose v2 plugin is required: 'docker compose version' has to work"

# The daemon being down is its own thing: the package is there, nobody started it.
if [[ -z "$NATIVE" ]] && ! docker info >/dev/null 2>&1; then
  if command -v systemctl >/dev/null && systemctl cat docker.service >/dev/null 2>&1 \
     && confirm "the docker daemon does not answer. Start it now ($SUDO systemctl enable --now docker)?"; then
    $SUDO systemctl enable --now docker || true
    sleep 2
  fi
  if ! docker info >/dev/null 2>&1; then
    # Told apart, because the two need different things done: no engine at all is a package to install,
    # an engine that is there is a service to start or a group to join.
    engine_missing && die "the docker client is here, but the engine is not: no dockerd, and no docker.service for systemd to start. Install it — on Debian and Ubuntu 'sudo apt-get install -y docker-ce containerd.io' with Docker's repository, or 'sudo apt-get install -y docker.io' without it, see https://docs.docker.com/engine/install/ — then run ./install.sh again"
    die "the docker daemon does not answer. Start it ($SUDO systemctl start docker), and if you are not root add yourself to the docker group: sudo usermod -aG docker \"$(id -un)\" — then log in again (or 'newgrp docker' in this shell)"
  fi
fi
[[ -n "$NATIVE" ]] || same "docker, docker compose, python3, openssl — present"

# ask VAR "question" "default value" [secret]
NOBODY="nobody is there to answer: the input ended. Run ./install.sh in a terminal, or set CMD_NONINTERACTIVE=1 and give the answers as environment variables — see INSTALL.md, \"Install without questions\""
ask() {
  local var="$1" q="$2" def="${3:-}" secret="${4:-}" val="${!1:-}"
  if [[ -z "$val" ]]; then
    if [[ "${CMD_NONINTERACTIVE:-}" == "1" ]]; then val="$def"
    # If the input ends, say so: a run with no terminal (a pipeline, a CI job, sudo without the environment)
    # used to die here with no explanation at all.
    elif [[ -n "$secret" ]]; then read -r -s -p "  $q: " val || die "$NOBODY"; echo
    else read -r -p "  $q${def:+ [$def]}: " val || die "$NOBODY"; fi
  fi
  printf -v "$var" '%s' "${val:-$def}"
}

step "2. Secrets and connections (.env)"
if [[ -e .env ]]; then
  same ".env already exists — leaving it alone"
  set -a; . ./.env; set +a
else
  # A platform to read is optional. "none" is a complete installation: the servers themselves report
  # through the agent, and a source can be added later (Settings, then ./install.sh --check).
  [[ -n "${PROXMOX_HOST:-}" ]] && CMD_SOURCE="proxmox"      # automation that passes the Proxmox answers means it
  [[ -n "$ON_PVE" ]] && note "this machine is a Proxmox node — its address, its name and a token can be taken from here"
  # Asked until the answer is one of the two, rather than died on. This is the first question after sudo
  # has asked for a password, and a line meant for sudo lands here often enough — as does a typo in one
  # word. Either way the install stopped at step 2 of 8, and everything up to it had to be done again.
  while :; do
    ask CMD_SOURCE "Virtualisation CMD reads on this site: proxmox, or none — servers report themselves through the agent" "$([[ -n "$ON_PVE" ]] && echo proxmox || echo none)"
    [[ "$CMD_SOURCE" == "proxmox" || "$CMD_SOURCE" == "none" ]] && break
    [[ "${CMD_NONINTERACTIVE:-}" == "1" || ! -t 0 ]] \
      && die "CMD_SOURCE: proxmox or none (other platforms arrive through the agent — agent/README.md)"
    # The answer itself is not printed back: if it was a password meant for sudo, echoing it would put it
    # on the screen and into whatever the install was piped through.
    note "that is neither — answer proxmox or none, or press Enter for none (other platforms arrive through the agent)"
    CMD_SOURCE=""
  done
  case "$CMD_SOURCE" in
    proxmox)
      # On the node itself, as root, the four questions below are already answered by the machine, and the
      # token is two commands rather than a trip through the web UI. It is still asked for: creating an
      # account on someone's cluster is a change to it, and CMD_PVE_TOKEN=1 is that permission in advance.
      if [[ -n "$ON_PVE" && "$(id -u)" -eq 0 && -z "${PROXMOX_TOKEN_ID:-}" ]]; then
        WANT_TOKEN=""
        if [[ "${CMD_PVE_TOKEN:-}" == "1" ]]; then WANT_TOKEN=1
        elif [[ "${CMD_NONINTERACTIVE:-}" != "1" && -t 0 ]]; then
          read -r -p "  create the read-only token for CMD now (cmd@pve!cmd, PVEAuditor)? [Y/n] " answer || answer=""
          [[ -z "$answer" || "$answer" =~ ^[YyДд] ]] && WANT_TOKEN=1
        fi
        if [[ -n "$WANT_TOKEN" ]]; then
          if TOKEN="$(bash scripts/proxmox/token.sh)"; then
            PROXMOX_TOKEN_ID="${TOKEN%%$'\t'*}"; PROXMOX_TOKEN_SECRET="${TOKEN##*$'\t'}"
            PROXMOX_HOST="${PROXMOX_HOST:-$(hostname -f 2>/dev/null || hostname)}"
            PROXMOX_NODE="${PROXMOX_NODE:-$(hostname)}"
            # The cluster CA, so the API certificate is verified instead of trusted blindly. The path
            # differs by road: the containers see data/pve as /pve, the services see the real folder.
            if [[ -f /etc/pve/pve-root-ca.pem ]]; then
              mkdir -p data/pve && cp /etc/pve/pve-root-ca.pem data/pve/pve-root-ca.pem
              if [[ -n "$NATIVE" ]]; then PROXMOX_CA_FILE="$CMD_HOME/data/pve/pve-root-ca.pem"
              else PROXMOX_CA_FILE=/pve/pve-root-ca.pem; fi
              note "the cluster CA was copied into data/pve — the API certificate will be verified"
            fi
          else
            note "the token was not created — answer the questions below with one made in the web UI"
          fi
        fi
      fi
      ask PROXMOX_HOST "Proxmox address (IP or name)" ""
      ask PROXMOX_PORT "Proxmox API port" "8006"
      ask PROXMOX_NODE "Proxmox node name (as in the web UI)" ""
      ask PROXMOX_TOKEN_ID "Read-only token ID (PVEAuditor role), like user@pam!name" ""
      ask PROXMOX_TOKEN_SECRET "Secret of this token" "" secret
      ask PROXMOX_POWER_TOKEN_ID "Token ID for starting/stopping containers and VMs (empty — no power control)" ""
      [[ -n "$PROXMOX_POWER_TOKEN_ID" ]] && ask PROXMOX_POWER_TOKEN_SECRET "Secret of the power token" "" secret
      ;;
    none|'')
      CMD_SOURCE="none"
      PROXMOX_HOST=""; PROXMOX_PORT="8006"; PROXMOX_NODE=""; PROXMOX_TOKEN_ID=""; PROXMOX_TOKEN_SECRET=""
      ;;
    *) die "CMD_SOURCE: proxmox or none (other platforms arrive through the agent — agent/README.md)" ;;
  esac
  ask ADMIN_USERNAME "CMD admin login" "admin"
  ask ADMIN_PASSWORD "Admin password (empty — generate one)" "" secret
  ask CMD_PORT "CMD port on this machine" "48000"
  # Linux has hostname -I. macOS has neither that flag nor one answer — and with Docker Desktop the
  # published port is on localhost anyway, while the Mac's own address changes under it every time it
  # joins another network, which is the one answer that would be wrong by tomorrow.
  DEFAULT_HOST="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [[ "$(uname -s)" == "Darwin" ]] && DEFAULT_HOST="localhost"
  ask NEXTAUTH_URL "Address CMD is opened at in the browser" "http://${DEFAULT_HOST:-127.0.0.1}:${CMD_PORT}"
  # Where agents present a client certificate. Left empty, the hub signs none at all and every server
  # stays on its token, with the certificate authority built and the listener published and unused —
  # which is what every fresh install used to end up with. The host is the one answered above, because
  # that is the address this machine is known at; the certificate of the listener carries it already
  # (agent-ca-init.sh derives its names from the same answer).
  AGENT_HOST="$(printf '%s' "$NEXTAUTH_URL" | sed -n 's|^https\{0,1\}://\([^:/]*\).*|\1|p')"
  agent_url_given="${CMD_AGENT_URL:-}"
  CMD_AGENT_URL="${CMD_AGENT_URL:-https://${AGENT_HOST:-127.0.0.1}:${CMD_AGENT_PORT:-48100}}"
  # The private link (docs/install/private-link.md): a WireGuard endpoint here, and every server that enrols
  # gets its place in it with its certificate — the agent installer puts wireguard-tools on that server
  # and brings the tunnel up. Asked here because the agents are told where to dial when they enrol, so a
  # tunnel switched on later leaves every server enrolled before it outside. A container of its own, so
  # the services road (--native) has none. CMD_VPN=yes and CMD_VPN_ENDPOINT answer it in automation.
  CMD_VPN_ENDPOINT="${CMD_VPN_ENDPOINT:-}"
  if [[ -z "$NATIVE" ]]; then
    while :; do
      ask CMD_VPN "Private link to agents over WireGuard: yes, or no — servers then report through a tunnel (yes/no)" "no"
      case "$CMD_VPN" in [YyДд]*) CMD_VPN="yes"; break ;; [NnНн]*) CMD_VPN="no"; break ;; esac
      [[ "${CMD_NONINTERACTIVE:-}" == "1" || ! -t 0 ]] && die "CMD_VPN: yes or no"
      note "answer yes or no"; CMD_VPN=""
    done
    if [[ "$CMD_VPN" == "yes" ]]; then
      ask CMD_VPN_ENDPOINT "Address agents dial for the tunnel: this machine's public IP or DNS name (forward ${CMD_VPN_PORT:-48400}/udp to it)" "${AGENT_HOST:-}"
      [[ -n "$CMD_VPN_ENDPOINT" ]] || die "CMD_VPN_ENDPOINT: the address agents dial for the tunnel (or CMD_VPN=no)"
      [[ "$CMD_VPN_ENDPOINT" == *:* ]] || CMD_VPN_ENDPOINT="${CMD_VPN_ENDPOINT}:${CMD_VPN_PORT:-48400}"
      # With a tunnel, agents talk to the hub inside it: a server in another network reaches no other address of
      # this machine, and one in this network reaches that one just as well. The certificate has to name it.
      if [[ -z "$agent_url_given" ]]; then
        CMD_AGENT_URL="https://${CMD_VPN_NET:-10.77.0}.1:${CMD_AGENT_PORT:-48100}"
        CMD_AGENT_SANS="${CMD_AGENT_SANS:-${CMD_VPN_NET:-10.77.0}.1${AGENT_HOST:+,$AGENT_HOST}}"
      fi
    else
      CMD_VPN_ENDPOINT=""
    fi
  fi
  if [[ "$CMD_SOURCE" == "proxmox" ]]; then
    [[ -n "$PROXMOX_HOST" && -n "$PROXMOX_NODE" && -n "$PROXMOX_TOKEN_ID" && -n "$PROXMOX_TOKEN_SECRET" ]] \
      || die "for a Proxmox site the address, node and token are all required (or answer none)"
  fi
  GEN_ADMIN=""
  if [[ -z "$ADMIN_PASSWORD" ]]; then ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=')"; GEN_ADMIN=1; fi
  PG_PASS="$(openssl rand -hex 24)"
  # In containers the database answers to the name of its own; natively it is PostgreSQL on this machine,
  # reached over the loopback address rather than a unix socket — Prisma takes a URL either way, and a URL
  # with a host is the one form that works the same on every distribution's socket path.
  PG_HOST="postgres:5432"; [[ -n "$NATIVE" ]] && PG_HOST="127.0.0.1:5432"
  umask 077
  cat > .env <<EOF
# Created by install.sh $(date +%F). Secrets — do not publish.
POSTGRES_DB=command_center
POSTGRES_USER=ccuser
POSTGRES_PASSWORD=${PG_PASS}
DATABASE_URL="postgresql://ccuser:${PG_PASS}@${PG_HOST}/command_center"
NEXTAUTH_SECRET=$(openssl rand -base64 32)
NEXTAUTH_URL=${NEXTAUTH_URL}
# Seals the connection passwords and tokens that sites keep in the database. Keep it: change it and those
# secrets can no longer be read, and every site's connection has to be entered again.
CMD_SECRET_KEY=$(openssl rand -base64 32)
# What CMD reads on this site besides the agents: proxmox or none. Empty Proxmox values = none;
# filling them in and restarting is all it takes to add Proxmox later.
CMD_SOURCE=${CMD_SOURCE}
PROXMOX_HOST=${PROXMOX_HOST}
PROXMOX_PORT=${PROXMOX_PORT}
PROXMOX_NODE=${PROXMOX_NODE}
PROXMOX_TOKEN_ID=${PROXMOX_TOKEN_ID}
PROXMOX_TOKEN_SECRET=${PROXMOX_TOKEN_SECRET}
PROXMOX_POWER_TOKEN_ID=${PROXMOX_POWER_TOKEN_ID:-}
PROXMOX_POWER_TOKEN_SECRET=${PROXMOX_POWER_TOKEN_SECRET:-}
# Proxmox cluster CA: copy /etc/pve/pve-root-ca.pem to data/pve/ and set /pve/pve-root-ca.pem (INSTALL.md).
# Installed on the node itself, or into a container by scripts/proxmox/create-ct.sh, this is already filled in.
PROXMOX_CA_FILE=${PROXMOX_CA_FILE:-}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
CMD_SYNC_TOKEN=$(openssl rand -hex 24)
# app → cc-runner (admin scripts, Ansible)
RUNNER_TOKEN=$(openssl rand -hex 24)
CMD_PORT=${CMD_PORT}
# The agents' own listener, where a call carries a client certificate as well as its token. Empty means
# no certificates are issued and every server reports on its token alone. With the private link on, this
# becomes the address inside the tunnel — https://10.77.0.1:48100 — and the port can then be closed on
# the firewall, which is what takes CMD off the internet entirely (docs/install/private-link.md).
CMD_AGENT_URL=${CMD_AGENT_URL}
CMD_AGENT_SANS=${CMD_AGENT_SANS:-}
# The private link: what an agent dials to reach the tunnel, host:port. Empty means no tunnel, and no
# server is offered a place in one (scripts/vpn.sh init makes the hub's keys; docs/install/private-link.md).
CMD_VPN_ENDPOINT=${CMD_VPN_ENDPOINT}
CMD_BACKUP_DIR=./data/backups
CMD_DOCS_DIR=./data/docs
WIKI_FS_WRITABLE=notes
# Web terminal: where SSH is allowed, name:address:port, comma-separated (more machines can be added on the Terminal page)
TERMINAL_ALLOWED_HOSTS=
# Optional: Cloudflare (Domain tab) and ZeroTier (VPN tab)
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_ZONE_ID=
ZEROTIER_NETWORK_ID=
# ZeroTier Central API token (my.zerotier.com → Account → API Access Tokens): live members on the VPN tab
ZEROTIER_API_TOKEN=
EOF
  umask 022
  chmod 600 .env
  CREATED+=(.env)
  note ".env created (mode 600)"
  [[ -n "$GEN_ADMIN" ]] && note "the admin password was generated — it is in .env, line ADMIN_PASSWORD"
fi

# The terminal's key for its exchange with the app, derived from NEXTAUTH_SECRET the way the app derives it
# (app/src/lib/terminal/hosts.ts), so the terminal no longer needs the secret itself — with which it could
# mint any session. Worked out again on every run: an .env from before it gets the line, and one whose
# secret was changed gets the new value rather than a key that no longer matches.
# The secret is read from .env itself, the way every service gets it: on a fresh install it exists only in
# the file just written (the heredoc above), never as a variable of this script — which is how the first
# version of this line died on every new machine while updates of an existing one went through.
auth_secret="$(set -a; . ./.env; printf '%s' "${NEXTAUTH_SECRET:-}")"
[[ -n "$auth_secret" ]] || die "NEXTAUTH_SECRET is missing from .env"
terminal_token="$(printf '%s' cc-terminal | openssl dgst -sha256 -hmac "$auth_secret" -r | cut -d' ' -f1)"
if [[ "$(sed -n 's/^TERMINAL_TOKEN=//p' .env | tail -1)" != "$terminal_token" ]]; then
  # rewritten in place (truncate, not replace), so .env keeps its owner and its mode 600
  env_rest="$(grep -v '^TERMINAL_TOKEN=' .env || true)"
  printf '%s\nTERMINAL_TOKEN=%s\n' "$env_rest" "$terminal_token" > .env
  detail "TERMINAL_TOKEN written to .env — the terminal's key, derived from NEXTAUTH_SECRET"
fi
TERMINAL_TOKEN="$terminal_token"; unset terminal_token env_rest auth_secret

# ── HTTPS of the hub itself ───────────────────────────────────────────────────────────────────────
# The application makes the certificate (app/src/lib/webTls.ts); what it cannot know from inside is what this
# machine is called and which addresses it has, so that is written down here on every run — an address that
# changed is picked up by running the installer again. The site's address moves from http to https only when it is
# exactly the plain port of this hub: behind a reverse proxy the address is the proxy's, and stays. The old
# address is kept as CMD_HTTP_URL, because that is where servers join and where the agents already report.
# CMD_HTTPS=off in .env (or in the environment) leaves the site on plain http.
env_get() { sed -n "s/^$1=//p" .env | tail -1 | tr -d '"'; }
env_set() {   # rewritten in place, so .env keeps its owner and its mode 600
  local rest; rest="$(grep -v "^$1=" .env || true)"
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" > .env
  # and here: an update has loaded the old .env into the environment, which compose puts before the file
  export "$1=$2"
}
machine_names() {
  { hostname 2>/dev/null; printf '%s.local\n' "$(hostname -s 2>/dev/null || hostname)"
    if [[ "$(uname -s)" == Darwin ]]; then ifconfig 2>/dev/null | awk '/inet /{print $2}'
    else ip -o -4 addr show scope global 2>/dev/null | awk '$2 !~ /^(docker|br-|veth|lo)/ {split($4,a,"/"); print a[1]}'; fi
  } | tr '[:upper:]' '[:lower:]' | grep -vE '^(127\.|localhost)' | awk 'NF && !seen[$0]++' | paste -sd, - || true
}
HTTPS_FROM=""
setup_https() {
  [[ -n "$(env_get CMD_HTTPS_PORT)" ]] || env_set CMD_HTTPS_PORT "${CMD_HTTPS_PORT:-48443}"
  local names; names="$(machine_names)"
  [[ "$(env_get CMD_WEB_NAMES)" == "$names" ]] || env_set CMD_WEB_NAMES "$names"
  mkdir -p data
  $SUDO mkdir -p data/web-tls/ca data/web-tls/live
  $SUDO chown -R "${OWNER:-1001:1001}" data/web-tls
  $SUDO chmod 700 data/web-tls data/web-tls/ca data/web-tls/live
  local off; off="$(env_get CMD_HTTPS)"; off="${off:-${CMD_HTTPS:-}}"
  case "$off" in off|no|0) [[ -n "$(env_get CMD_HTTPS)" ]] || env_set CMD_HTTPS off; note "HTTPS: off (CMD_HTTPS in .env)"; return 0 ;; esac
  local at host; at="$(env_get NEXTAUTH_URL)"; at="${at%/}"
  host="${at#http://}"; host="${host%:*}"
  [[ "$at" == "http://$host:$(env_get CMD_PORT)" && "$host" != *[:/]* && -n "$host" ]] || return 0
  HTTPS_FROM="$at"
  env_set CMD_HTTP_URL "$at"
  env_set NEXTAUTH_URL "https://$host:$(env_get CMD_HTTPS_PORT)"
  note "the site moves to https://$host:$(env_get CMD_HTTPS_PORT) — agents keep using $at"
}
# After the start: a site whose address is https and does not answer there is a site nobody can sign in to.
check_https() {
  [[ "$(env_get NEXTAUTH_URL)" == https://*:"$(env_get CMD_HTTPS_PORT)" ]] || return 0
  command -v curl >/dev/null || return 0
  for _ in $(seq 1 30); do
    curl -ks -o /dev/null --max-time 3 "https://127.0.0.1:$(env_get CMD_HTTPS_PORT)/api/health" && return 0
    sleep 1
  done
  [[ -n "$HTTPS_FROM" ]] || { note "HTTPS does not answer on port $(env_get CMD_HTTPS_PORT) — look at: docker compose logs nginx app"; return 0; }
  note "HTTPS does not answer — the site goes back to $HTTPS_FROM. Why: the logs of nginx and of the application; try again: ./install.sh --update"
  env_set NEXTAUTH_URL "$HTTPS_FROM"
  if [[ -n "$NATIVE" ]]; then
    SUDO="$SUDO" bash scripts/native/environment.sh "$ROOT" "$CMD_SERVICE_USER" >/dev/null
    $SUDO systemctl restart cmd-app
    SUDO="$SUDO" bash scripts/native/web.sh "$ROOT" >/dev/null
  else
    docker compose up -d app nginx
  fi
}

step "3. Folders and SSH keys"
mkdir -p data/backups/snapshots data/docs/notes data/pve data/ssh data/templates
# Everything the containers write belongs to uid 1001, the unprivileged user inside them: known_hosts, the
# template editor's files, the database backups and the writable wiki folder. chmod goes through sudo as well —
# otherwise the mode change, and a second run of the installer, trip over a folder that is already 1001's.
$SUDO chmod 700 data/ssh
OWNER="${OWNER:-1001:1001}"
$SUDO chown "$OWNER" data/ssh data/templates data/docs/notes
setup_https
# data/backups goes recursively, and snapshots/ is created here rather than left to whoever writes first.
# A server's inventory lands in data/backups/snapshots/<hostname>.json, written by the site inside the
# container. Where that folder was made by something else — an installation from before this line, a first
# snapshot written while the image ran as another user — it belongs to a uid the site is not, and every
# snapshot after that fails with EACCES. The server still enrols, the agent still spools, and the only
# trace is one line in the log: the server sits in CMD with no inventory and nothing says why.
$SUDO chown -R "$OWNER" data/backups
for k in terminal-keys host-shutdown-key firewall-key; do
  mkdir -p "$k"
  # a repeated install: the folder already belongs to 1001, so take it back for the moment of writing the key
  [[ -w "$k" ]] || $SUDO chown "$(id -un)" "$k"
  chmod 700 "$k"
  if [[ ! -e "$k/id_ed25519" ]]; then
    ssh-keygen -q -t ed25519 -N '' -C "cmd-$k" -f "$k/id_ed25519"
    detail "created key $k/id_ed25519"
  fi
  # cc-app and cc-terminal run as uid 1001 and read the keys (mode 600)
  $SUDO chown -R "$OWNER" "$k"
done
detail "where to put the public keys — see INSTALL.md, section \"SSH keys\""
# The terminal's public key, in .env, for cc-app to hand to a server that lets the terminal in
# (agent/setup-terminal.sh → /api/agent/terminal). Public, so it is no secret in .env; read through sudo
# because the folder is 1001's and mode 700 by now. Rewritten only when it changed.
terminal_pub="$($SUDO cat terminal-keys/id_ed25519.pub 2>/dev/null | head -1 || true)"
if [[ -n "$terminal_pub" && "$(sed -n 's/^TERMINAL_PUBLIC_KEY=//p' .env | tail -1)" != "\"$terminal_pub\"" ]]; then
  env_rest="$(grep -v '^TERMINAL_PUBLIC_KEY=' .env || true)"
  printf '%s\nTERMINAL_PUBLIC_KEY="%s"\n' "$env_rest" "$terminal_pub" > .env
  detail "TERMINAL_PUBLIC_KEY written to .env — what a server adds to authorized_keys to let the terminal in"
fi
unset terminal_pub env_rest

# The hub's own CA for agents (platform/protocols.md, «Взаимный TLS»): signs the client certificate an
# agent gets at enrolment, and the certificate of the agents' own TLS listener in nginx. Never overwritten
# on a second run — overwriting it would lock out every agent at once.
# as root where sudo is used: the folder belongs to the application's uid, and a check that cannot see
# ca.key would take an existing CA for a missing one
$SUDO env CMD_CA_OWNER="$OWNER" bash scripts/agent-ca-init.sh 2>&1 | { grep -vE 'left alone|^done: |self-signature ok|^subject=' || true; } | sed 's/^/  /'
detail "agents' certificate authority: data/agent-ca (CMD_AGENT_SANS in .env adds the names agents dial)"

step "4. Site description (site.json)"
if [[ -e site.json ]]; then
  same "site.json already exists — leaving it alone"
else
  ask PROMETHEUS_URL "Prometheus address (empty — CMD reads its own store, where the agents push)" ""
  ask LOKI_URL "Loki address (empty — none)" ""
  ask ALERTMANAGER_URL "Alertmanager address (empty — none)" ""
  # auto-discovery: the server and its template, ports, shelf, switches, modules — from Proxmox and Prometheus
  CREATED+=(site.json)
  python3 scripts/discover.py --prometheus "$PROMETHEUS_URL" --loki "$LOKI_URL" --alertmanager "$ALERTMANAGER_URL" --write >"$ROOT/.discover.log" 2>&1 \
    || { cat "$ROOT/.discover.log" >&2; rm -f "$ROOT/.discover.log"; die "site.json could not be made"; }
  # with nothing to look at there is nothing found either: the list of what is missing helps only a site that has a source
  if [[ -n "$VERBOSE$PROMETHEUS_URL" || "${CMD_SOURCE:-none}" == proxmox ]]; then sed 's/^/  /' "$ROOT/.discover.log"; else note "site.json created"; fi
  rm -f "$ROOT/.discover.log"
  if [[ -z "$PROMETHEUS_URL" ]]; then
    # No Prometheus of your own: the source of metrics is CMD's own store (cc-victoria), the one the
    # agents' vmagent pushes into. It answers the same query API, so the charts read it with no change.
    python3 - <<'SETPROM'
import json
site = json.load(open('site.json'))
site.setdefault('prometheus', {})['url'] = 'http://victoria:8428'
json.dump(site, open('site.json', 'w'), indent=2, ensure_ascii=False)
SETPROM
    detail "metrics source: CMD's own store http://victoria:8428 — what the agents send is read from there"
  fi
  detail "what was found and what is missing — above; the same is on the Site page in CMD"
fi

step "5. Containers and VMs (inventory.json)"
[[ -e inventory.json ]] || CREATED+=(inventory.json)
if [[ -e inventory.json ]]; then same "inventory.json already exists — refresh it with scripts/audit.sh"
elif [[ "${CMD_SOURCE:-none}" != "proxmox" ]]; then
  echo '{}' > inventory.json
  detail "no platform to read yet — empty inventory.json; servers appear as their agents report (Settings → Agents)"
elif scripts/audit.sh >/dev/null 2>&1; then note "inventory.json created: $(python3 -c "import json;print(len(json.load(open('inventory.json')).get('nodes',[])))") containers and VMs"
else echo '{}' > inventory.json; note "Proxmox did not answer — an empty inventory.json was created; run scripts/audit.sh later"; fi

if [[ ! -e docker-compose.override.yml ]]; then
  CREATED+=(docker-compose.override.yml)
  cat > docker-compose.override.yml <<EOF
# Created by install.sh: the site files cc-app reads. Add your own folders for the Docs section here as well:
#       - /path/on/host:/data/wiki/Name[:ro]
services:
  app:
    volumes:
      - ${ROOT}/inventory.json:/inventory.json:ro
      - ${ROOT}/site.json:/site.json:ro
EOF
  detail "docker-compose.override.yml created"
fi

step "6. Checking the site"
if python3 scripts/check-site.py --brief; then same "nothing wrong (the whole list: ./install.sh --check)"
else note "CMD will start, but some blocks stay empty until these are fixed"; fi

if [[ "$MODE" == "--no-start" ]]; then say "Files are ready. Start: docker compose up -d --build"; exit 0; fi

# CMD's ports live in 48000-48999 (see INSTALL.md, "The ports CMD uses"). That range is inside the one
# Linux hands out to outgoing connections (32768-60999), so a client socket can be holding 48000 at the
# moment CMD starts, and the bind fails for no reason anyone will guess. Reserving the range costs nothing
# and ends that class of bug. Best effort: in some containers the knob is read-only, and CMD runs anyway.
# /etc/sysctl.d belongs to root, so this goes through $SUDO like the key folders above. It used to test
# whether the folder was writable by the user running the installer — never true without root — and quietly
# skipped the whole thing on every ordinary install.
reserve_ports() {
  local conf=/etc/sysctl.d/90-cmd-ports.conf want=48000-48999
  [[ -d /etc/sysctl.d ]] || return 0
  local now; now="$(sysctl -n net.ipv4.ip_local_reserved_ports 2>/dev/null || true)"
  case ",$now," in *",$want,"*) return 0 ;; esac
  if ! printf '# CMD keeps its own ports out of the range Linux uses for outgoing connections.\nnet.ipv4.ip_local_reserved_ports = %s\n' "${now:+$now,}$want" \
       | $SUDO tee "$conf" >/dev/null 2>&1; then
    note "could not write $conf — ports $want stay in the ephemeral range, a busy port can delay a start"
    return 0
  fi
  if $SUDO sysctl -p "$conf" >/dev/null 2>&1; then detail "ports $want reserved from the ephemeral range ($conf)"
  else $SUDO rm -f "$conf"; note "could not reserve ports $want on this kernel — harmless, but a busy port can delay a start"; fi
}
reserve_ports

# The private link, when it was asked for: the hub's keys are made on this machine, by wg from
# wireguard-tools (scripts/vpn.sh init), and the tunnel container starts with the rest below. Only on a
# fresh install with an answer of yes — an existing tunnel is never made again, which would lock out
# every agent in it, and a site that said no keeps saying no until someone runs scripts/vpn.sh init.
if [[ -z "$NATIVE" && "${CMD_VPN:-}" == "yes" ]] && ! $SUDO test -e data/vpn/wg0.base.conf; then
  say "Private link (WireGuard)"
  if ! command -v wg >/dev/null; then
    mgr="$(pkg_manager)"
    # CMD_VPN=yes in automation is the permission in writing; at a terminal the command is shown first
    if [[ -n "$mgr" && "$mgr" != brew ]] \
       && { [[ "${CMD_NONINTERACTIVE:-}" == "1" ]] || confirm "install wireguard-tools ($(install_command "$mgr" wireguard-tools))?"; }; then
      run_install "$mgr" wireguard-tools >/dev/null || true
    fi
  fi
  if ! command -v wg >/dev/null; then
    note "wireguard-tools is not installed — CMD starts without the tunnel; install it, then: sudo scripts/vpn.sh init && docker compose --profile vpn up -d"
  elif $SUDO bash scripts/vpn.sh init | { grep -v "start it: docker compose" || true; }; then
    VPN_STARTS=1
  else
    note "the tunnel was not set up — CMD starts without it; try again: sudo scripts/vpn.sh init"
  fi
fi

step "7. Build and start"
# From here the files stay: the database is about to be created with the secrets that are in .env, so
# throwing it away would leave a database nobody can open. A failure here is fixed and the install re-run.
trap - EXIT INT TERM
if [[ -n "$NATIVE" ]]; then
  # Everything a native install needs and a container install does not — PostgreSQL, nginx, a Node
  # runtime, the units — is done there, in one place, where it can be read as one story.
  CMD_SERVICE_USER="$CMD_SERVICE_USER" SUDO="$SUDO" bash scripts/native/bring-up.sh
else
  # The tunnel is a profile of its own, started by scripts/vpn.sh — and so a plain `up` never rebuilt it:
  # an update brought new code to every container but this one. Where it runs, it is updated with the rest.
  profiles=()
  { [[ -n "${VPN_STARTS:-}" ]] || docker inspect cc-vpn >/dev/null 2>&1; } && profiles=(--profile vpn)
  # nginx is a stock image with our files mounted in: new files are no reason for compose to recreate it, and
  # it went on with the old configuration until something else restarted it
  proxy_was="$(docker inspect -f '{{.State.StartedAt}}' cc-nginx 2>/dev/null || true)"
  quietly "building the images (the first time takes a few minutes)" docker compose ${profiles[@]+"${profiles[@]}"} build || die "the images were not built"
  quietly "starting the containers" docker compose ${profiles[@]+"${profiles[@]}"} up -d || die "the containers did not start"
  if [[ -n "$proxy_was" && "$proxy_was" == "$(docker inspect -f '{{.State.StartedAt}}' cc-nginx 2>/dev/null)" ]]; then
    docker compose restart nginx >/dev/null 2>&1 || note "nginx did not restart — later: docker compose restart nginx"
  fi
  printf '  waiting for readiness'
  for _ in $(seq 1 60); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' cc-app 2>/dev/null)" == "healthy" ]] && { echo " — ready"; break; }
    printf '.'; sleep 5
  done
  # cc-app healthy is not yet CMD reachable: the address people open is the proxy's published port, and the
  # proxy comes up a moment after the app. Wait for that door too, so the address printed below answers.
  port="$(sed -n 's/^CMD_PORT=//p' .env | tr -d '"' | tail -1)"
  command -v curl >/dev/null && for _ in $(seq 1 30); do
    curl -s -o /dev/null --max-time 3 "http://127.0.0.1:${port:-48000}/api/health" && break
    sleep 1
  done
fi
check_https
set -a; . ./.env; set +a
say "CMD: ${NEXTAUTH_URL:-http://localhost:${CMD_PORT:-48000}}   login: ${ADMIN_USERNAME}${ADMIN_PASSWORD:+   (password — in $PWD/.env)}"
if [[ -z "$UPDATE" && "${NEXTAUTH_URL:-}" == https://*:"${CMD_HTTPS_PORT:-48443}" ]]; then
  note "the browser warns once: this certificate was made here, and it does not know the hub yet."
  note "to end that, add the trust file on your computer: Settings → System → HTTPS. Its SHA-256, to compare:"
  note "$($SUDO openssl x509 -in data/web-tls/ca/ca.crt -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2)"
fi
# The binaries servers are given are build output: the copy above leaves them alone, so after an update they
# would still be the ones this hub was first installed with — and every server "updated" from it would get them.
if ls agent/dist/cmd-agent-* >/dev/null 2>&1; then
  ( cd agent && ./build.sh refresh ) | sed 's/^/  /' \
    || note "the agent could not be rebuilt — servers keep getting the previous one; later: cd $PWD/agent && ./build.sh refresh"
fi
# The machine CMD is installed on is a server like any other, and it is the one machine whose address is
# never in doubt — so it enrols itself rather than waiting for someone to make an invitation by hand.
# CMD_SELF_AGENT=0 turns it off; it is skipped, with a line saying so, when anything goes wrong, because a
# CMD that is up must not be reported as a failed install over an extra agent.
if [[ "${CMD_SELF_AGENT:-1}" != "0" ]]; then
  step "8. This machine as a server of its own"
  # Already enrolled: a second invitation and a new token would be for nothing. Its agent is brought up to date
  # with the rest. Asked through sudo: the folder with the token is root's, and a check that cannot see into it
  # took every update for a machine that was never enrolled.
  if $SUDO test -s /var/lib/cmd-agent/token 2>/dev/null; then
    if $SUDO test -x /usr/local/bin/cmd-agent-update; then
      [[ -z "$SUDO" ]] || $SUDO true   # asked here: a command in the background cannot ask (`sudo -v` asks even where NOPASSWD is set)
      quietly "this machine's own agent" $SUDO /usr/local/bin/cmd-agent-update || note "the agent was not updated; later: sudo /usr/local/bin/cmd-agent-update"
    else
      note "this machine already reports to CMD; its agent was not touched"
    fi
  elif scripts/enrol-self.sh --metrics "${CMD_SELF_METRICS:-push}"; then :; else
    note "could not enrol this machine — CMD itself is fine; try later: scripts/enrol-self.sh"
  fi
fi

if [[ -n "$UPDATE" ]]; then
  note "updated. Servers with an older agent are named in Settings → Agents, with the command for them"
else
  [[ -z "${ADMIN_PASSWORD:-}" ]] || note "after the first sign-in delete the ADMIN_PASSWORD line from $PWD/.env"
  note "next: Settings → Agents → Add a server gives the command to run on it"
fi
