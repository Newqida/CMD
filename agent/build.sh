#!/usr/bin/env bash
# Builds the agent as one static binary per platform, into dist/.
#   ./build.sh                     linux/amd64
#   ./build.sh arm64               linux/arm64
#   ./build.sh amd64 windows       windows/amd64 (cmd-agent-<version>-windows-amd64.exe)
#   ./build.sh arm64 darwin        macOS on Apple Silicon (amd64 darwin for an Intel Mac)
#   ./build.sh all                 every platform CMD ships
#   ./build.sh refresh             the platforms already in dist/, those whose source has changed since
# CGO is off, so the binary depends on no library on the host and runs on old systems too.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
version="$(sed -n 's/^const version = "\(.*\)"$/\1/p' main.go)"
mkdir -p dist
# what a binary was made from: dist/ is build output, and an update of CMD brings new sources next to old
# binaries — without this the hub went on handing out the agent it was first installed with
source_id="$(cat go.mod ./*.go build.sh | sha256sum | cut -d' ' -f1)"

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
  echo "$source_id" > "$out.source"
  printf 'built %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
}

if [ "${1:-}" = refresh ]; then
  for os in linux windows darwin; do for arch in amd64 arm64; do
    ext=''; [ "$os" = windows ] && ext='.exe'
    ls dist/cmd-agent-*-"$os-$arch$ext" >/dev/null 2>&1 || continue
    [ "$(cat "dist/cmd-agent-$version-$os-$arch$ext.source" 2>/dev/null)" = "$source_id" ] || one "$os" "$arch"
  done; done
elif [ "${1:-amd64}" = all ]; then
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
