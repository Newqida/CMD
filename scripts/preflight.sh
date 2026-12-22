#!/usr/bin/env bash
# Everything GitHub Actions checks, run here first — so a push cannot turn the repository red.
#
#   scripts/preflight.sh              # checks the COMMITTED tree (what a push would actually send)
#   scripts/preflight.sh --worktree   # checks the files as they are now, uncommitted work included
#   scripts/preflight.sh --fast       # skips the checks that need Docker (app suite, migrations, agent)
#
# Why the committed tree by default: a working copy on a live site always has local work in it, and
# GitHub only ever sees what was committed. Checking the working copy is the usual way to be green
# locally and red on GitHub.
#
# Exit code 0 — every check passed. 1 — the list of what failed is at the end.
# Needs: python3; and docker for the app suite and the migrations (skipped with --fast).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"

MODE="head"; FAST=""
while [ $# -gt 0 ]; do
  case "$1" in
    --worktree) MODE="worktree"; shift ;;
    --fast) FAST=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

failed=()
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
pass() { printf '  ok    %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; failed+=("$1"); }
run()  { # run "name" cmd... — quiet while it works, prints the tail of the output when it fails
  local name="$1"; shift
  local log; log="$(mktemp)"
  if "$@" > "$log" 2>&1; then pass "$name"; else fail "$name"; sed 's/^/        /' "$log" | tail -15; fi
  rm -f "$log"
}

# ---------------------------------------------------------------------------------------------------
# The tree to check. HEAD is exported to a temporary folder, so that what is checked is what a push
# would carry — not whatever is half-edited in the working copy.
# ---------------------------------------------------------------------------------------------------
TREE="$ROOT"
if [ "$MODE" = "head" ]; then
  git -C "$ROOT" rev-parse HEAD >/dev/null 2>&1 || { echo "not a git repository — use --worktree" >&2; exit 1; }
  TREE="$(mktemp -d)"
  trap 'rm -rf "$TREE"' EXIT
  git -C "$ROOT" -c safe.directory='*' archive HEAD | tar -x -C "$TREE"
  echo "checking the committed tree ($(git -C "$ROOT" rev-parse --short HEAD)); uncommitted files: $(git -C "$ROOT" status --porcelain | wc -l)"
else
  echo "checking the working copy as it is"
fi

step "1. Nothing of this site leaves it"
if [ -s "$ROOT/.publish-deny" ]; then
  deny="$(mktemp)"; grep -v '^\s*#' "$ROOT/.publish-deny" | sed '/^\s*$/d' > "$deny"
  # the public copy is this tree minus the paths in .publishignore (internal notes, publish scripts)
  PUB="$(mktemp -d)"; cp -a "$TREE/." "$PUB/"
  if [ -f "$ROOT/.publishignore" ]; then
    while read -r p; do case "$p" in ''|'#'*) continue ;; esac; rm -rf "$PUB/${p%/}"; done < "$ROOT/.publishignore"
  fi
  # the list itself and installed packages are never published (both are outside git), and a short string
  # turns up in minified vendor code by chance — in --worktree mode both made this gate fail on every run
  hits="$(cd "$PUB" && grep -rnIiF -f "$deny" --exclude-dir=.git --exclude-dir=node_modules --exclude=.publish-deny . | wc -l)"
  [ "$hits" -eq 0 ] && pass "nothing from .publish-deny in what gets published" \
    || fail "strings from .publish-deny in the public part: $hits — to see them: grep -rnIiF -f .publish-deny ."
  # the same strings inside the internal paths are fine only while those paths stay out of the copy
  inside="$(cd "$TREE" && grep -rnIiF -f "$deny" --exclude-dir=.git --exclude-dir=node_modules --exclude=.publish-deny . | wc -l)"
  if [ "$inside" -gt "$hits" ]; then
    printf '  note  %s more hit(s) live in paths .publishignore strips (docs/, publish scripts) —\n' "$((inside - hits))"
    printf '        they would become public if this repository itself is ever pushed as it is\n'
  fi
  rm -rf "$PUB"; rm -f "$deny"
elif [ "${CMD_NO_PUBLISH_DENY:-}" = "1" ]; then
  # A clone with no site of its own has nothing to hide, and says so on purpose.
  printf '  skip  no .publish-deny, and CMD_NO_PUBLISH_DENY=1 says this clone has no site data to keep out\n'
else
  # A missing list used to be a "skip", and the push went on — which is exactly how a site's address
  # reached the public part on 14.12. A gate that opens when its list is gone is no gate: no list, no pass.
  fail "no .publish-deny — the strings of this site that must never be published are not checked for. Put the list back (see HANDOVER), or set CMD_NO_PUBLISH_DENY=1 on a clone that has no site data"
fi
if [ "$MODE" = "head" ]; then
  bad="$(git -C "$ROOT" ls-files | grep -E '(^|/)\.env$|id_ed25519$|id_rsa$|^site\.json$|^inventory\.json$' | wc -l)"
  [ "$bad" -eq 0 ] && pass "no .env, keys or site files are tracked" || fail "tracked files that must never be committed: $bad"
  keys="$(git -C "$ROOT" grep -lE 'BEGIN (OPENSSH|RSA|EC|DSA) PRIVATE KEY' -- . ':!.github' | wc -l)"
  [ "$keys" -eq 0 ] && pass "no private key in any tracked file" || fail "a private key is committed in $keys file(s)"
fi

step "2. Scripts, templates, translations"
# every .sh at any depth, as CI does it: the native and Proxmox scripts live in folders of their own
( cd "$TREE" && for f in $(find . -name '*.sh' -not -path './node_modules/*' -not -path './app/node_modules/*') deploy/host/cmd-backup/cmd-backup; do
    [ -e "$f" ] || continue; bash -n "$f" || exit 1; done ) \
  && pass "shell syntax" || fail "shell syntax"
# An update is copied over the version before it: what the new one dropped has to go, what the site keeps has to stay.
run "an update removes the files a version dropped" bash -c '
  set -e; T="$(mktemp -d)"; trap "rm -rf \"$T\"" EXIT; cd "$T"
  mkdir -p new/app/src new/agent old/app/src/gone old/agent/dist old/data
  touch new/install.sh new/app/src/kept.ts new/agent/main.go
  touch old/install.sh old/app/src/kept.ts "old/app/src/gone/a (b).ts" old/agent/main.go old/agent/old.go old/agent/dist/built old/data/x old/.env
  bash "$0/scripts/drop-removed.sh" new old
  for f in "old/app/src/gone/a (b).ts" old/agent/old.go; do if [ -e "$f" ]; then echo "still there: $f"; exit 1; fi; done
  for f in old/app/src/kept.ts old/agent/main.go old/agent/dist/built old/data/x old/.env; do if [ ! -e "$f" ]; then echo "lost: $f"; exit 1; fi; done' "$TREE"
run "python syntax" bash -c "cd '$TREE' && python3 -m py_compile scripts/*.py deploy/exporters/*/*.py app/scripts/check-i18n.py"
run "device templates and example configs" python3 "$TREE/scripts/check-templates.py"
run "every UI string exists in ru / en / pl" bash -c "cd '$TREE/app' && python3 scripts/check-i18n.py --strict"
# The Windows installers and the cloud-init file, as CI checks them. Neither can be run here — there is no
# Windows and no hypervisor — but a file that does not parse is a file that was never going to work, and
# that much is free. PowerShell comes from a container, since this machine has none.
if command -v docker >/dev/null; then
  run "PowerShell syntax (the Windows installers)" docker run --rm -v "$TREE":/w:ro -w /w \
    mcr.microsoft.com/powershell:latest pwsh -NoProfile -Command '
      $bad = $false
      foreach ($f in @("install.ps1", "agent/install.ps1")) {
        $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $f), [ref]$null, [ref]$errors) | Out-Null
        if ($errors) { $bad = $true; $errors | ForEach-Object { Write-Host ("{0}: {1}" -f $f, $_.Message) } }
      }
      if ($bad) { exit 1 }'
fi
# The YAML, and the shell script inside it: a cloud-init file is read by a machine nobody is watching.
# In a container, because pyyaml is not something every machine has and installing it here would be rude.
if command -v docker >/dev/null; then
  run "cloud-init user data, and the shell in it" docker run --rm -v "$TREE":/w:ro -w /w python:3.13-alpine \
    sh -c 'pip install --quiet --disable-pip-version-check pyyaml >/dev/null 2>&1 \
      && apk add --no-progress -q bash >/dev/null 2>&1 \
      && python -c "
import io, subprocess, sys, tempfile, yaml
data = yaml.safe_load(io.open(\"deploy/cloud-init/cmd.yaml\", encoding=\"utf-8\"))
script = data[\"runcmd\"][0][2]
with tempfile.NamedTemporaryFile(\"w\", suffix=\".sh\", delete=False) as f:
    f.write(script)
sys.exit(subprocess.call([\"bash\", \"-n\", f.name]))
"'
fi

if [ -n "$FAST" ]; then
  step "3-6. App suite, migrations, the agent build and its packages — skipped (--fast)"
else
  command -v docker >/dev/null || { echo "docker not found — rerun with --fast" >&2; exit 1; }
  NODE_IMAGE="${PREFLIGHT_NODE_IMAGE:-node:24-trixie-slim}"
  [ -d "$ROOT/app/node_modules" ] || { echo "app/node_modules is missing — run 'cd app && npm ci' once" >&2; exit 1; }

  step "3. App — types, lint, tests, dead code"
  # the live node_modules is mounted in: npm ci inside a container every time would be minutes of waiting
  app_in_container() {
    docker run --rm -v "$TREE":/src -v "$ROOT/app/node_modules":/src/app/node_modules -w /src/app -e CI=1 "$NODE_IMAGE" "$@"
  }
  # The Prisma client is generated code, and a schema change leaves the one on disk a version behind. CI
  # generates it before every check, so without this a tree could pass here and still turn GitHub red —
  # which is the one thing this script exists to prevent.
  run "prisma client matches the schema" app_in_container ./node_modules/.bin/prisma generate
  run "typecheck (tsc)"    app_in_container ./node_modules/.bin/tsc --noEmit
  run "lint (eslint)"      app_in_container ./node_modules/.bin/eslint .
  run "unit tests"         app_in_container ./node_modules/.bin/vitest run --reporter=dot
  run "dead code (knip)"   app_in_container ./node_modules/.bin/knip

  step "4. Migrations apply and match schema.prisma"
  pg="preflight-pg-$$"; net="preflight-net-$$"
  docker network create "$net" >/dev/null 2>&1
  docker run -d --name "$pg" --network "$net" -e POSTGRES_USER=ci -e POSTGRES_PASSWORD=ci -e POSTGRES_DB=ci postgres:16.16-alpine >/dev/null
  ready=""
  for _ in $(seq 1 40); do docker exec "$pg" pg_isready -U ci >/dev/null 2>&1 && { ready=1; break; }; sleep 1; done
  if [ -z "$ready" ]; then fail "postgres for the migration check did not start"; else
    mig() { docker run --rm --network "$net" -v "$TREE":/src -v "$ROOT/app/node_modules":/src/app/node_modules \
      -w /src/app -e CI=1 -e DATABASE_URL="postgresql://ci:ci@$pg:5432/ci" "$NODE_IMAGE" "$@"; }
    run "migrations apply to an empty database" mig ./node_modules/.bin/prisma migrate deploy
    run "the result equals schema.prisma" mig ./node_modules/.bin/prisma migrate diff \
      --from-url "postgresql://ci:ci@$pg:5432/ci" --to-schema-datamodel prisma/schema.prisma --exit-code
  fi
  docker rm -f "$pg" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1

  # 5. The agent builds for every platform it is shipped for. Its source is split by build tag
  # (inventory_linux.go / inventory_windows.go), and a mistake on one side is invisible on the other:
  # only a build per platform catches it.
  step "5. Agent — builds for Linux, Windows and macOS"
  GO_IMAGE="${PREFLIGHT_GO_IMAGE:-golang:1.23-bookworm}"
  agent_go() {
    docker run --rm -v "$TREE/agent":/src -w /src -e HOME=/tmp -e GOCACHE=/tmp/gocache -e CGO_ENABLED=0 \
      -e GOOS="$1" "$GO_IMAGE" /usr/local/go/bin/go "${@:2}"
  }
  run "agent builds for linux"    agent_go linux build -o /tmp/cmd-agent .
  run "agent builds for windows"  agent_go windows build -o /tmp/cmd-agent.exe .
  run "agent builds for macos"    agent_go darwin build -o /tmp/cmd-agent-darwin .
  run "agent vet (linux)"         agent_go linux vet ./...
  run "agent vet (windows)"       agent_go windows vet ./...
  run "agent vet (macos)"         agent_go darwin vet ./...
  run "agent tests"               agent_go linux test ./...

  # The packages, because CI builds them and this is meant to be the superset of CI. It is also the check
  # that caught the .rpm not building at all: rpm refuses a file the spec does not list, and nothing here
  # had opened a package in months.
  step "6. Agent packages"
  packages() (
    cd "$TREE/agent"
    ./build.sh amd64 >/dev/null && ./build.sh arm64 >/dev/null
    ./package.sh >/dev/null
    for f in dist/cmd-agent_*_amd64.deb dist/cmd-agent_*_arm64.deb \
             dist/cmd-agent-*.x86_64.rpm dist/cmd-agent-*.aarch64.rpm; do
      [ -s "$f" ] || { echo "missing: $f" >&2; return 1; }
    done
  )
  run "four packages build, for both architectures" packages
fi

echo
if [ "${#failed[@]}" -eq 0 ]; then
  printf '\033[1mAll green — this tree will not turn GitHub red.\033[0m\n'
  exit 0
fi
printf '\033[1m%s check(s) failed:\033[0m\n' "${#failed[@]}"
printf '  - %s\n' "${failed[@]}"
echo "Docker images and the fresh install are not checked here — GitHub Actions does that (ci.yml)."
exit 1
