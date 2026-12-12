#!/usr/bin/env bash
# Puts vmagent into dist/, so install.sh can set up metrics on a server that has no internet.
#   ./fetch-vmagent.sh                 linux/amd64, the version below
#   ./fetch-vmagent.sh arm64           linux/arm64
#   ./fetch-vmagent.sh arm64 darwin    macOS on Apple Silicon (the agent runs vmagent there too)
#   ./fetch-vmagent.sh amd64 v1.158.0  another version
#
# Metrics are not our code: vmagent scrapes the local exporters and does Prometheus remote-write into
# CMD's own VictoriaMetrics. This script only fetches it and checks what it fetched.
#
# Two ways in, tried in this order:
#   1. the official container image — CMD already needs docker, and this avoids a 150 MB download;
#   2. the release tarball from GitHub, with its sha256 checked against the published checksums file.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# linux or darwin may stand anywhere among the arguments, as build.sh takes them; what is left is the
# architecture and the version, in that order.
os="linux"; rest=""
for a in "$@"; do
  case "$a" in
    linux|darwin) os="$a" ;;
    *) rest="$rest $a" ;;
  esac
done
# shellcheck disable=SC2086
set -- $rest
arch="${1:-amd64}"
version="${2:-v1.157.0}"          # keep in step with the cc-victoria image in docker-compose.yml
out="dist/vmagent-${version}-${os}-${arch}"
mkdir -p dist

from_image() {
  local image="victoriametrics/vmagent:${version}" cid
  # The container image holds a Linux binary and nothing else, so a Mac's vmagent comes from the tarball.
  [ "$os" = linux ] || return 1
  command -v docker >/dev/null || return 1
  docker pull --platform "linux/${arch}" "$image" >/dev/null || return 1
  echo "image: $(docker image inspect "$image" --format '{{index .RepoDigests 0}}' 2>/dev/null || echo "$image")"
  cid="$(docker create --platform "linux/${arch}" "$image")" || return 1
  docker cp "$cid:/vmagent-prod" "$out" >/dev/null && docker rm -f "$cid" >/dev/null
}

from_tarball() {
  local base="https://github.com/VictoriaMetrics/VictoriaMetrics/releases/download/${version}"
  local tar="vmutils-${os}-${arch}-${version}.tar.gz" tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  echo "downloading $tar (about 150 MB — the bundle holds every vm* tool)"
  curl -fsSL -o "$tmp/$tar" "$base/$tar" || return 1
  curl -fsSL -o "$tmp/sums" "$base/vmutils-${os}-${arch}-${version}_checksums.txt" || return 1
  (cd "$tmp" && grep -F " $tar" sums | sha256sum -c -) || { echo "checksum does not match — refusing" >&2; return 1; }
  tar -xzf "$tmp/$tar" -C "$tmp" vmagent-prod || return 1
  install -m 755 "$tmp/vmagent-prod" "$out"
}

if from_image; then
  echo "took vmagent out of the container image"
elif from_tarball; then
  echo "took vmagent from the release tarball"
else
  echo "could not get vmagent ${version} for ${os}/${arch}" >&2
  exit 1
fi

chmod 755 "$out"
sha256sum "$out" > "$out.sha256"
printf 'ready %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
"./$out" -version 2>/dev/null | head -1 || true
