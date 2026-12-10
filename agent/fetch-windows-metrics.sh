#!/usr/bin/env bash
# Puts the two Windows metric binaries into dist/, so a Windows server can be set up without reaching the
# internet itself: install.ps1 takes them from the same folder it takes cmd-agent.exe from.
#
#   ./fetch-windows-metrics.sh                                  the versions below
#   ./fetch-windows-metrics.sh v0.31.3 v1.157.0                 windows_exporter, then vmagent
#
# Neither is our code. windows_exporter is what Windows metrics are read with, the way node_exporter is on
# Linux; vmagent scrapes it locally and pushes Prometheus remote-write into CMD's own VictoriaMetrics.
# Both downloads are checked against the checksums their release publishes — an unverified binary that is
# about to run as a service on somebody's server is not worth the convenience.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
exporter_version="${1:-v0.31.3}"
vmagent_version="${2:-v1.157.0}"   # keep in step with the cc-victoria image in docker-compose.yml
mkdir -p dist

fetch_exporter() {
  local base="https://github.com/prometheus-community/windows_exporter/releases/download/${exporter_version}"
  local name="windows_exporter-${exporter_version#v}-amd64.exe"
  local out="dist/windows_exporter-${exporter_version}-amd64.exe" tmp
  if [ -e "$out" ]; then
    echo "already here: $out"
    return 0
  fi
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  echo "downloading $name"
  curl -fsSL -o "$tmp/$name" "$base/$name" || return 1
  # the release publishes one checksums file for everything in it
  if curl -fsSL -o "$tmp/sums" "$base/sha256sums.txt"; then
    (cd "$tmp" && grep -F " $name" sums | sha256sum -c -) || { echo "checksum does not match — refusing" >&2; return 1; }
  else
    echo "no published checksums for ${exporter_version} — refusing rather than guessing" >&2
    return 1
  fi
  install -m 755 "$tmp/$name" "$out"
  sha256sum "$out" > "$out.sha256"
  printf 'ready %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
}

fetch_vmagent() {
  local base="https://github.com/VictoriaMetrics/VictoriaMetrics/releases/download/${vmagent_version}"
  local zip="vmutils-windows-amd64-${vmagent_version}.zip"
  local out="dist/vmagent-${vmagent_version}-windows-amd64.exe" tmp
  if [ -e "$out" ]; then
    echo "already here: $out"
    return 0
  fi
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  echo "downloading $zip (the bundle holds every vm* tool)"
  curl -fsSL -o "$tmp/$zip" "$base/$zip" || return 1
  curl -fsSL -o "$tmp/sums" "$base/vmutils-windows-amd64-${vmagent_version}_checksums.txt" || return 1
  (cd "$tmp" && grep -F " $zip" sums | sha256sum -c -) || { echo "checksum does not match — refusing" >&2; return 1; }
  # unzip where it exists, python3 where it does not: a CMD host has python3 for the i18n checks anyway,
  # and asking somebody to install unzip to set up metrics would be a silly place to stop
  if command -v unzip >/dev/null; then
    unzip -o -q "$tmp/$zip" -d "$tmp" || return 1
  elif command -v python3 >/dev/null; then
    python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/$zip" "$tmp" || return 1
  else
    echo "neither unzip nor python3 is here to open the vmagent bundle" >&2
    return 1
  fi
  # the name inside the archive has carried a -prod suffix for years; take whichever is there
  local inner
  inner="$(find "$tmp" -name 'vmagent*.exe' | head -1)"
  [ -n "$inner" ] || { echo "no vmagent*.exe inside $zip" >&2; return 1; }
  install -m 755 "$inner" "$out"
  sha256sum "$out" > "$out.sha256"
  printf 'ready %s (%s)\n' "$out" "$(du -h "$out" | cut -f1)"
}

fetch_exporter || { echo "windows_exporter ${exporter_version} could not be fetched" >&2; exit 1; }
fetch_vmagent  || { echo "vmagent ${vmagent_version} could not be fetched" >&2; exit 1; }
echo "both are in dist/ — install.ps1 -Metrics push will use them"
