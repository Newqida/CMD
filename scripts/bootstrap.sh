#!/usr/bin/env bash
# Command Center — one command on a machine that has nothing.
#
#   curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
#
# It works out what this machine is, installs what is missing, fetches the latest release and runs the
# ordinary installer — the same install.sh, with the same questions and the same result. Nothing here is a
# second way to install CMD; this is the first mile, and it ends inside install.sh.
#
# What it decides by itself, and how to decide instead:
#   CMD_REF=dev            a branch or tag to install, instead of the latest release
#   CMD_NATIVE=1           systemd services instead of containers (install.sh --native)
#   CMD_ON_HOST=1          on a Proxmox host: install on the host itself, not in a new container
#   CMD_INSTALL_DEPS=0     install no packages — say what is missing and stop
#   plus every answer install.sh takes (ADMIN_USERNAME, CMD_PORT, CMD_SOURCE … — INSTALL.md)
set -euo pipefail

REPO="${CMD_REPO:-Newqida/CMD}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

# ── A pipe is not a keyboard ───────────────────────────────────────────────────────────────────────
# Piped into bash, this script's stdin is the download, not the person — so install.sh's questions would
# read the rest of the script as their answers. The terminal is still there under /dev/tty, so take it
# back; where there is none (a CI job, a cloud-init script) the install goes ahead on the defaults.
if [[ ! -t 0 ]]; then
  if [[ -c /dev/tty ]] && (exec 0</dev/tty) 2>/dev/null; then
    exec 0</dev/tty
  else
    export CMD_NONINTERACTIVE=1
    note "no terminal to ask in — installing with the default answers"
  fi
fi

# Installing the missing packages is what was asked for by running this at all; it is still said out loud,
# and CMD_INSTALL_DEPS=0 turns it off.
export CMD_INSTALL_DEPS="${CMD_INSTALL_DEPS:-1}"

say "Command Center — installing on this machine"

# ── What is this machine ──────────────────────────────────────────────────────────────────────────
OS="$(uname -s)"
PVE=""; command -v pveversion >/dev/null 2>&1 && PVE=1
IN_LXC=""; grep -qa 'container=lxc' /proc/1/environ 2>/dev/null && IN_LXC=1
WSL=""; grep -qi microsoft /proc/version 2>/dev/null && WSL=1
SUDO=""; [[ "$(id -u)" -ne 0 ]] && SUDO="sudo"

case "$OS" in
  Linux) ;;
  Darwin)
    # macOS has no systemd and no Docker of its own. Both roads out of here need a decision from the
    # person — which Docker, or Homebrew's PostgreSQL — so this says which commands, rather than guessing.
    say "This is macOS"
    if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
      note "Docker answers — carrying on"
    else
      note "CMD needs either Docker Desktop (docker.com/products/docker-desktop) or Colima:"
      note "  brew install colima docker docker-compose && colima start --cpu 2 --memory 4"
      note "then run this command again. A hub on a Mac without Docker is not here yet (INSTALL.md)"
      exit 1
    fi
    ;;
  *) die "$OS is not a system CMD installs on. Linux, or macOS with Docker — INSTALL.md" ;;
esac

[[ -n "$WSL" ]] && note "WSL — install into the Linux home (~), not /mnt/c: INSTALL.md, \"Windows and macOS\""

# ── Which road ────────────────────────────────────────────────────────────────────────────────────
# A Proxmox host is the one machine where the default is not to install here at all. Proxmox does not
# support Docker on the host, and a hypervisor is the last place to add a second package manager's worth
# of services — so the default is a container of its own, made by the script that knows how.
if [[ -n "$PVE" && -z "${CMD_ON_HOST:-}" ]]; then
  say "This is a Proxmox host"
  note "CMD will go into a container of its own (Debian 13) — scripts/proxmox/create-ct.sh"
  note "to install on the host instead: CMD_ON_HOST=1 (that road is --native, without Docker)"
  ROAD="ct"
elif [[ -n "${CMD_NATIVE:-}" ]]; then
  ROAD="native"
elif command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  ROAD="docker"
  note "Docker answers — the containers road"
elif [[ -n "$PVE" ]]; then
  # On the host, by its owner's word. Installing Docker here is exactly what Proxmox asks people not to do.
  ROAD="native"
  note "on the host, without Docker: systemd services (install.sh --native)"
elif [[ -n "$IN_LXC" ]]; then
  # Docker inside an LXC container needs nesting turned on from the host, and that is a line in the
  # container's configuration on a machine this script cannot reach. The services road needs nothing of
  # the kind, so it is the default here — with Docker already working, the branch above has it instead.
  ROAD="native"
  note "an LXC container without Docker — systemd services (Docker here would need nesting=1 on the host)"
else
  ROAD="docker"
  note "Docker is not installed yet — it will be, with the rest"
fi

[[ "$ROAD" == "native" ]] && export CMD_NATIVE=1

# ── The source ────────────────────────────────────────────────────────────────────────────────────
# Run from inside a clone, this installs that clone: the person has already chosen what to install, and
# downloading a release over it would quietly install something else.
HERE=""
# Piped into bash there is no script file at all, and BASH_SOURCE is unset — the download road below is
# then the only one, which is exactly right.
[[ -n "${BASH_SOURCE[0]:-}" ]] && HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." 2>/dev/null && pwd || true)"
if [[ -n "$HERE" && -f "$HERE/install.sh" && -f "$HERE/docker-compose.yml" ]]; then
  SRC="$HERE"
  say "Installing the tree this script is in: $SRC"
else
  say "Fetching CMD"
  for c in curl tar; do command -v "$c" >/dev/null || MISSING="${MISSING:-} $c"; done
  if [[ -n "${MISSING:-}" ]]; then
    for m in apt-get dnf yum pacman zypper apk; do command -v "$m" >/dev/null && { MGR="$m"; break; }; done
    [[ -n "${MGR:-}" ]] || die "install${MISSING} and run this again"
    [[ "$CMD_INSTALL_DEPS" == "1" ]] || die "missing:${MISSING} — install them and run this again"
    note "installing${MISSING}"
    case "$MGR" in
      apt-get) $SUDO apt-get update -qq && $SUDO apt-get install -y -qq $MISSING ;;
      dnf|yum) $SUDO "$MGR" install -y -q $MISSING ;;
      pacman)  $SUDO pacman -Sy --needed --noconfirm $MISSING ;;
      zypper)  $SUDO zypper -q install -y $MISSING ;;
      apk)     $SUDO apk add --quiet $MISSING ;;
    esac
  fi
  # The latest release, unless a ref was named. The API is asked for the tag rather than trusting
  # "latest" to be a branch; if it cannot be reached, the default branch is the honest fallback.
  REF="${CMD_REF:-}"
  if [[ -z "$REF" ]]; then
    REF="$(curl -fsSL --max-time 20 "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null \
           | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1 || true)"
    [[ -n "$REF" ]] || { REF=main; note "no release answered — installing the main branch"; }
  fi
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  note "release $REF"
  # A release carries its source archive and the SHA-256 of it (.github/workflows/release.yml). Where both
  # are there, the archive is installed only if the sum matches. A branch, or a release from before the
  # sums were published, has none — that is said out loud, and the plain archive of the ref is used.
  # CMD_REQUIRE_CHECKSUM=1 turns that fallback into a refusal.
  ARCHIVE="$TMP/cmd.tar.gz"
  base="https://github.com/$REPO/releases/download/$REF"
  if curl -fsSL --max-time 30 "$base/SHA256SUMS" -o "$TMP/SHA256SUMS" 2>/dev/null; then
    want="$(awk -v f="cmd-$REF.tar.gz" '$2 == f || $2 == "*" f {print $1}' "$TMP/SHA256SUMS" | head -1)"
    [[ -n "$want" ]] || die "SHA256SUMS of $REF names no cmd-$REF.tar.gz — refusing to guess"
    curl -fsSL --max-time 300 "$base/cmd-$REF.tar.gz" -o "$ARCHIVE" || die "could not download cmd-$REF.tar.gz"
    if command -v sha256sum >/dev/null; then got="$(sha256sum "$ARCHIVE" | cut -d' ' -f1)"
    else got="$(shasum -a 256 "$ARCHIVE" | cut -d' ' -f1)"; fi
    [[ "$got" == "$want" ]] || die "cmd-$REF.tar.gz does not match its SHA-256 (got $got, published $want) — not installing it"
    note "checksum verified: $want"
  else
    [[ "${CMD_REQUIRE_CHECKSUM:-}" == "1" ]] && die "$REF publishes no SHA256SUMS and CMD_REQUIRE_CHECKSUM=1"
    note "$REF has no published checksum (a branch, or an older release) — trusting the download to GitHub's TLS alone"
    curl -fsSL --max-time 300 "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$ARCHIVE" \
      || die "could not download $REPO at $REF"
  fi
  tar -xzf "$ARCHIVE" -C "$TMP" || die "the archive of $REF does not unpack"
  rm -f "$ARCHIVE" "$TMP/SHA256SUMS"
  SRC="$(find "$TMP" -maxdepth 1 -mindepth 1 -type d | head -1)"
  [[ -f "$SRC/install.sh" ]] || die "the download has no install.sh — is $REPO at $REF a CMD tree?"
fi

# ── Hand over ─────────────────────────────────────────────────────────────────────────────────────
cd "$SRC"
if [[ "$ROAD" == "ct" ]]; then
  exec bash scripts/proxmox/create-ct.sh
fi

ARGS=()
[[ "$ROAD" == "native" ]] && ARGS+=(--native)
# install.sh does its own sudo for the few things that need root, and refuses to be run as a user who
# cannot. Started as root — this script's usual case, piped into bash by root — it simply carries on.
exec bash install.sh ${ARGS[@]+"${ARGS[@]}"}
