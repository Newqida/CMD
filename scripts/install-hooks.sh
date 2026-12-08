#!/usr/bin/env bash
# Turns on this repository's git hooks (.githooks/): pre-push runs scripts/preflight.sh, so a push cannot
# make GitHub red. One command, and git keeps using them:
#
#   scripts/install-hooks.sh          # on
#   scripts/install-hooks.sh --off    # back to git's default hooks
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ "${1:-}" = "--off" ]; then
  git config --unset core.hooksPath || true
  echo "hooks are off — git uses .git/hooks again"
  exit 0
fi
chmod +x .githooks/* scripts/preflight.sh
git config core.hooksPath .githooks
echo "hooks are on: $(git config core.hooksPath)"
echo "  pre-push → scripts/preflight.sh (git push --no-verify to skip it once)"
