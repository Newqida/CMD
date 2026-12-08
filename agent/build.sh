#!/usr/bin/env bash
# Builds the agent as one static binary per platform, into dist/.
#   ./build.sh                 linux/amd64
#   ./build.sh arm64           linux/arm64
# CGO is off, so the binary depends on no library on the host and runs on old distributions too.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
arch="${1:-amd64}"
version="$(sed -n 's/^const version = "\(.*\)"$/\1/p' main.go)"
out="dist/cmd-agent-${version}-linux-${arch}"
mkdir -p dist

build() { CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags '-s -w' -o "$out" .; }

if command -v go >/dev/null; then
  build
else
  # no Go on this machine — build in a container, as CMD does for the app
  docker run --rm -v "$PWD":/src -w /src -e CGO_ENABLED=0 -e GOOS=linux -e GOARCH="$arch" \
    golang:1.23-bookworm go build -trimpath -ldflags '-s -w' -o "$out" .
fi

sha256sum "$out" > "$out.sha256"
printf 'built %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
