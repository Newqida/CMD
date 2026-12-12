#!/usr/bin/env bash
# Node and VictoriaMetrics for an install without Docker: the two pieces no distribution can be relied on
# to have in the version CMD is built against.
#
# They are fetched from where their authors publish them, pinned to a version, and checked against a hash
# that is in this repository rather than beside the download — a hash served from the same place as the
# file it describes only proves the file arrived whole. Nothing is added to the machine's package sources:
# a CMD install must not change where the rest of the system gets its software from.
#
# Usage: scripts/native/runtime.sh <where-to-put-it>
set -euo pipefail

DEST="${1:?where the runtime goes}"
SUDO="${SUDO:-}"

NODE_VERSION="v24.24.0"
NODE_SHA_x64="e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17"
NODE_SHA_arm64="1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31"
VM_VERSION="v1.157.0"
VM_SHA_amd64="7b31192da6cf805b8b9244a904b022948e8022a067a822c30cb9f94600d0c387"
VM_SHA_arm64="e5368dec72d212dcb2b994345ab872245299000d37197f723123e63a50e573b5"

note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

case "$(uname -m)" in
  x86_64|amd64) NODE_ARCH=x64;   NODE_SHA="$NODE_SHA_x64";   VM_ARCH=amd64; VM_SHA="$VM_SHA_amd64" ;;
  aarch64|arm64) NODE_ARCH=arm64; NODE_SHA="$NODE_SHA_arm64"; VM_ARCH=arm64; VM_SHA="$VM_SHA_arm64" ;;
  *) die "no pinned runtime for $(uname -m) — CMD is built for x86_64 and arm64" ;;
esac

verify() {
  local file="$1" want="$2"
  local got; got="$(sha256sum "$file" | cut -d' ' -f1)"
  [[ "$got" == "$want" ]] || die "the download does not match its pinned checksum — refusing it
    file:     $file
    expected: $want
    got:      $got"
}

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

$SUDO mkdir -p "$DEST/bin"

# ── Node ──────────────────────────────────────────────────────────────────────────────────────────────
if [[ -x "$DEST/node/bin/node" ]] && "$DEST/node/bin/node" --version 2>/dev/null | grep -qx "$NODE_VERSION"; then
  note "node $NODE_VERSION is already here"
else
  tarball="node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  note "fetching node $NODE_VERSION ($NODE_ARCH)"
  curl -fsSL -o "$work/$tarball" "https://nodejs.org/dist/${NODE_VERSION}/${tarball}" \
    || die "node could not be downloaded from nodejs.org"
  verify "$work/$tarball" "$NODE_SHA"
  tar -xJf "$work/$tarball" -C "$work"
  $SUDO rm -rf "$DEST/node"
  $SUDO mv "$work/node-${NODE_VERSION}-linux-${NODE_ARCH}" "$DEST/node"
  note "node: $DEST/node/bin/node ($("$DEST/node/bin/node" --version))"
fi

# ── VictoriaMetrics ───────────────────────────────────────────────────────────────────────────────────
if [[ -x "$DEST/bin/victoria-metrics" ]] && "$DEST/bin/victoria-metrics" -version 2>&1 | grep -q "${VM_VERSION}"; then
  note "victoria-metrics $VM_VERSION is already here"
else
  tarball="victoria-metrics-linux-${VM_ARCH}-${VM_VERSION}.tar.gz"
  note "fetching victoria-metrics $VM_VERSION ($VM_ARCH)"
  curl -fsSL -o "$work/$tarball" \
    "https://github.com/VictoriaMetrics/VictoriaMetrics/releases/download/${VM_VERSION}/${tarball}" \
    || die "victoria-metrics could not be downloaded from github.com"
  verify "$work/$tarball" "$VM_SHA"
  tar -xzf "$work/$tarball" -C "$work"
  # The archive holds one binary named victoria-metrics-prod; the unit calls it by the plainer name.
  $SUDO install -m 755 "$work/victoria-metrics-prod" "$DEST/bin/victoria-metrics"
  note "victoria-metrics: $DEST/bin/victoria-metrics"
fi
