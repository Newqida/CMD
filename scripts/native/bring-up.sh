#!/usr/bin/env bash
# CMD without Docker: PostgreSQL, nginx and four systemd services instead of seven containers.
#
# Called by install.sh --native as its last step, with the questions already answered and .env already
# written. Everything here is about this machine rather than about CMD: which package manager it has,
# where its PostgreSQL keeps its socket, how its nginx is laid out.
#
# Running it again is safe and is how an installed CMD is updated: the build is redone, the units are
# rewritten, the services restarted. Nothing already in place — the database, the keys, .env — is touched.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
ROOT="$PWD"
HOME_DIR="$ROOT"
USER_NAME="${CMD_SERVICE_USER:-cmd}"
SUDO="${SUDO:-}"
NODE="$HOME_DIR/runtime/node/bin/node"
NPM="$HOME_DIR/runtime/node/bin/npm"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

# Running a command as another account. "$SUDO -u postgres" cannot be it: as root SUDO is empty and the
# line turns into "-u postgres psql", which is not a command at all — the install died there on its first
# real run, with PostgreSQL perfectly healthy beside it.
as_user() {
  local who="$1"; shift
  if [[ "$(id -u)" -eq 0 ]]; then
    if command -v runuser >/dev/null; then runuser -u "$who" -- "$@"; else su -s /bin/sh "$who" -c "$(printf '%q ' "$@")"; fi
  else
    sudo -u "$who" "$@"
  fi
}

[[ -f .env ]] || die "no .env — run ./install.sh --native, which writes it"
set -a; . ./.env; set +a
id -u "$USER_NAME" >/dev/null 2>&1 || die "the account $USER_NAME does not exist — install.sh --native creates it"

# The runner runs whatever an admin types, so it gets an account of its own. Under $USER_NAME it could read
# cmd-native.env (the group's), the application's /proc/<pid>/environ and every file the application owns,
# and write over the application's code — everything the container used to keep from it.
RUNNER_NAME="${USER_NAME}-runner"
if ! id -u "$RUNNER_NAME" >/dev/null 2>&1; then
  $SUDO useradd --system --no-create-home --home-dir /var/lib/cmd-runner --shell /usr/sbin/nologin "$RUNNER_NAME" 2>/dev/null \
    || $SUDO useradd --system --no-create-home --home-dir /var/lib/cmd-runner --shell /sbin/nologin "$RUNNER_NAME" \
    || die "could not create the account $RUNNER_NAME — make it by hand and run this again"
  note "created the account the runner runs as: $RUNNER_NAME"
fi
export RUNNER_NAME

# ── 1. What this machine is missing ───────────────────────────────────────────────────────────────────
say "7a. System packages"
mgr=""
for m in apt-get dnf yum pacman zypper; do command -v "$m" >/dev/null && { mgr="$m"; break; }; done
[[ -n "$mgr" ]] || die "no package manager I can drive — install PostgreSQL, nginx and xz by hand, then run this again"

pkgs=()
command -v psql    >/dev/null || pkgs+=(postgresql)
command -v nginx   >/dev/null || pkgs+=(nginx)
command -v xz      >/dev/null || pkgs+=(xz)
command -v ssh     >/dev/null || pkgs+=(openssh-client)
command -v ping    >/dev/null || pkgs+=(iputils-ping)
command -v ansible >/dev/null || pkgs+=(ansible)

if [[ ${#pkgs[@]} -gt 0 ]]; then
  # The names differ per distribution; the ones above are Debian's, so the others are mapped here. Only
  # what is missing is installed, and the command is printed before it runs.
  mapped=()
  for p in "${pkgs[@]}"; do
    case "$mgr:$p" in
      dnf:postgresql|yum:postgresql) mapped+=(postgresql-server postgresql) ;;
      pacman:postgresql)   mapped+=(postgresql) ;;
      *:openssh-client)    case "$mgr" in apt-get) mapped+=(openssh-client) ;; pacman) mapped+=(openssh) ;; *) mapped+=(openssh-clients) ;; esac ;;
      *:iputils-ping)      case "$mgr" in apt-get) mapped+=(iputils-ping) ;; *) mapped+=(iputils) ;; esac ;;
      *:xz)                case "$mgr" in apt-get) mapped+=(xz-utils) ;; *) mapped+=(xz) ;; esac ;;
      *) mapped+=("$p") ;;
    esac
  done
  case "$mgr" in
    apt-get) cmd="$SUDO apt-get update && $SUDO apt-get install -y ${mapped[*]}" ;;
    dnf|yum) cmd="$SUDO $mgr install -y ${mapped[*]}" ;;
    pacman)  cmd="$SUDO pacman -Sy --needed --noconfirm ${mapped[*]}" ;;
    zypper)  cmd="$SUDO zypper install -y ${mapped[*]}" ;;
  esac
  note "missing: ${pkgs[*]}"
  note "running: $cmd"
  # The string above is for the eye; what runs is the same command with its words kept as words, so none
  # of them is read as shell a second time (it went through eval, as root, before).
  as=(); [[ -n "$SUDO" ]] && as=("$SUDO")
  case "$mgr" in
    apt-get) ${as[@]+"${as[@]}"} apt-get update && ${as[@]+"${as[@]}"} apt-get install -y "${mapped[@]}" ;;
    dnf|yum) ${as[@]+"${as[@]}"} "$mgr" install -y "${mapped[@]}" ;;
    pacman)  ${as[@]+"${as[@]}"} pacman -Sy --needed --noconfirm "${mapped[@]}" ;;
    zypper)  ${as[@]+"${as[@]}"} zypper install -y "${mapped[@]}" ;;
  esac || die "the packages could not be installed — install them by hand and run this again"
else
  note "postgresql, nginx, ssh, ping, ansible — present"
fi

# ── 2. PostgreSQL ─────────────────────────────────────────────────────────────────────────────────────
say "7b. Database"
# Red Hat and Arch ship PostgreSQL without a data directory; Debian and SUSE make one for you.
if [[ ! -d /var/lib/pgsql/data/base && -x /usr/bin/postgresql-setup ]]; then
  $SUDO /usr/bin/postgresql-setup --initdb >/dev/null 2>&1 || true
elif command -v initdb >/dev/null && [[ -d /var/lib/postgres && ! -d /var/lib/postgres/data/base ]]; then
  as_user postgres initdb -D /var/lib/postgres/data >/dev/null 2>&1 || true
fi
$SUDO systemctl enable --now postgresql >/dev/null 2>&1 || $SUDO systemctl start postgresql \
  || die "PostgreSQL would not start — 'systemctl status postgresql' says why"

for _ in $(seq 1 30); do as_user postgres psql -tAc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
as_user postgres psql -tAc 'select 1' >/dev/null 2>&1 || die "PostgreSQL is running but does not answer as the postgres user"

# The role and the database are made only if they are not there. A second run must never reset a password
# the installed CMD is already using, nor touch data.
if [[ "$(as_user postgres psql -tAc "select 1 from pg_roles where rolname='${POSTGRES_USER}'")" != "1" ]]; then
  as_user postgres psql -qc "create role \"${POSTGRES_USER}\" with login password '${POSTGRES_PASSWORD}'" >/dev/null
  note "created the database role ${POSTGRES_USER}"
fi
if [[ "$(as_user postgres psql -tAc "select 1 from pg_database where datname='${POSTGRES_DB}'")" != "1" ]]; then
  as_user postgres createdb -O "${POSTGRES_USER}" "${POSTGRES_DB}"
  note "created the database ${POSTGRES_DB}"
fi
note "database: ${POSTGRES_DB} on 127.0.0.1:5432, owned by ${POSTGRES_USER}"

# The folders the services write to. install.sh made the ones a container install needs; these two are
# this road's own, and a unit whose ReadWritePaths names a folder that is not there does not start at all
# — which is how the metrics store failed on the first real run.
$SUDO mkdir -p "$HOME_DIR/data/victoria" "$HOME_DIR/data/vpn/pub" "$HOME_DIR/data/vpn/peers"
$SUDO chown "$USER_NAME:$USER_NAME" "$HOME_DIR/data/victoria" "$HOME_DIR/data/vpn/peers"
# The hub signs an agent's certificate with the CA key, so the account that runs CMD has to read it. On an
# install that was made for containers first, those files belong to uid 1001 — this takes them over.
[[ -d "$HOME_DIR/data/agent-ca" ]] && $SUDO chown -R "$USER_NAME:$USER_NAME" "$HOME_DIR/data/agent-ca"

# the site's own certificate: the application makes it, nginx reads it as root
$SUDO mkdir -p "$HOME_DIR/data/web-tls/ca" "$HOME_DIR/data/web-tls/live"
$SUDO chown -R "$USER_NAME:$USER_NAME" "$HOME_DIR/data/web-tls"
$SUDO chmod 700 "$HOME_DIR/data/web-tls"

# ── 3. Node and VictoriaMetrics ───────────────────────────────────────────────────────────────────────
say "7c. Runtime"
SUDO="$SUDO" bash scripts/native/runtime.sh "$HOME_DIR/runtime"

# ── 4. The application ────────────────────────────────────────────────────────────────────────────────
say "7d. Building the application"
export PATH="$HOME_DIR/runtime/node/bin:$PATH"
(
  cd app
  note "installing dependencies (a few minutes the first time)"
  "$NPM" ci --no-audit --no-fund --loglevel=error
  "$NODE" node_modules/prisma/build/index.js generate >/dev/null
  note "building"
  NODE_ENV=production "$NPM" run build --loglevel=error
)
(
  cd terminal
  "$NPM" ci --omit=dev --no-audit --no-fund --loglevel=error
)

# What the container's final stage copies, assembled here instead: the standalone server, the static
# files it serves, and the Prisma client and CLI the start-time migration needs.
say "7e. Assembling what runs"
RT="$HOME_DIR/runtime/app"
$SUDO rm -rf "$RT"
$SUDO mkdir -p "$RT"
$SUDO cp -a app/.next/standalone/. "$RT/"
$SUDO mkdir -p "$RT/.next"
$SUDO cp -a app/.next/static "$RT/.next/static"
$SUDO cp -a app/public "$RT/public"
$SUDO cp -a app/prisma "$RT/prisma"
$SUDO cp -a app/scripts "$RT/scripts"
$SUDO cp -a app/ansible "$RT/ansible"
# The standalone build already carries a node_modules of its own, so these are merged into it rather than
# placed beside it: "cp -a src dest" where dest exists puts src INSIDE it, which left @prisma/@prisma and
# a Prisma CLI that could not find its own engines. The trailing /. copies the contents instead.
for d in .prisma @prisma prisma; do
  $SUDO mkdir -p "$RT/node_modules/$d"
  $SUDO cp -a "app/node_modules/$d/." "$RT/node_modules/$d/"
done
$SUDO chmod +x "$RT/scripts/backup.sh" "$RT/scripts/db-migrate.sh"
$SUDO chown -R "$USER_NAME:$USER_NAME" "$RT"
note "runtime/app: $(du -sh "$RT" | cut -f1)"

bash scripts/native/environment.sh "$HOME_DIR" "$USER_NAME"
bash scripts/native/services.sh "$HOME_DIR" "$USER_NAME"
bash scripts/native/web.sh "$HOME_DIR"

say "7f. Waiting for CMD to answer"
for _ in $(seq 1 60); do
  [[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${CMD_PORT:-48000}/api/health" || true)" == "200" ]] \
    && { note "CMD answers on port ${CMD_PORT:-48000}"; exit 0; }
  printf '.'; sleep 5
done
echo
note "CMD did not answer in five minutes. What it says: journalctl -u cmd-app -n 50"
exit 1
