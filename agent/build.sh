#!/usr/bin/env bash
# Builds the agent as one static binary per platform, into dist/.
#   ./build.sh                     linux/amd64
#   ./build.sh arm64               linux/arm64
#   ./build.sh amd64 windows       windows/amd64 (cmd-agent-<version>-windows-amd64.exe)
#   ./build.sh arm64 darwin        macOS on Apple Silicon (amd64 darwin for an Intel Mac)
#   ./build.sh all                 every platform CMD ships
# CGO is off, so the binary depends on no library on the host and runs on old systems too.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
version="$(sed -n 's/^const version = "\(.*\)"$/\1/p' main.go)"
mkdir -p dist

# go may be on this machine or only in a container, as CMD does for the app
if command -v go >/dev/null; then
  build_one() { # $1 os, $2 arch, $3 out
    CGO_ENABLED=0 GOOS="$1" GOARCH="$2" go build -trimpath -ldflags '-s -w' -o "$3" .
  }
else
  build_one() {
    docker run --rm -v "$PWD":/src -w /src -e HOME=/tmp -e GOCACHE=/tmp/gocache \
      -e CGO_ENABLED=0 -e GOOS="$1" -e GOARCH="$2" \
      golang:1.23-bookworm /usr/local/go/bin/go build -trimpath -ldflags '-s -w' -o "$3" .
  }
fi

one() { # $1 os, $2 arch
  local ext=''
  [ "$1" = windows ] && ext='.exe'
  local out="dist/cmd-agent-${version}-$1-$2${ext}"
  build_one "$1" "$2" "$out"
  sha256sum "$out" > "$out.sha256"
  printf 'built %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
}

if [ "${1:-amd64}" = all ]; then
  one linux amd64
  one linux arm64
  one windows amd64
  # Both Macs: Apple Silicon first, because that is what a Mac bought in the last five years is. The hub
  # hands out whichever the machine asking for it needs (app/src/lib/agentBundle.ts).
  one darwin arm64
  one darwin amd64
else
  one "${2:-linux}" "${1:-amd64}"
fi
