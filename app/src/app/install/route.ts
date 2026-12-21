import { bundleState, type Platform } from '@/lib/agentBundle'

// GET /install — the one command stage 4 asks for:
//
//   curl -fsSL https://<hub>/install | sh -s -- --token cmd-enrol-…
//
// What comes back is a bootstrap, not an installer. It fetches the agent folder's files from this hub into
// a temporary directory and runs agent/install.sh, which stays the only place that knows what installing
// means — a second copy of that knowledge inside a template string here would drift within a month.
//
// Public on purpose: there is no secret in it. The enrolment token is the secret, it is typed by whoever
// runs the command, and without it nothing is enrolled. The hub address is taken from NEXTAUTH_URL and
// never from the Host header, which the caller controls.
export const dynamic = 'force-dynamic'

export async function GET() {
  const hub = (process.env.NEXTAUTH_URL ?? '').replace(/\/+$/, '')
  const state = await bundleState()
  return new Response(script(hub, state.agents, state.vmagents), {
    headers: {
      'Content-Type': 'text/x-shellscript; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

function script(hub: string, agents: Platform[], vmagents: Platform[]): string {
  const have = agents.length > 0 ? agents.join(' ') : ''
  return `#!/bin/sh
# CMD agent — bootstrap. Fetches what this hub serves and runs the installer from the agent folder.
#
#   curl -fsSL ${hub || 'https://<hub>'}/install | sh -s -- --token cmd-enrol-…
#   …                                           | sh -s -- --token … --device srv-01
#   …                                           | sh -s -- --token … --no-metrics
#
# Every option is passed through to install.sh untouched; --hub is filled in for you.
set -eu

hub='${hub}'
available='${have}'
vmagents='${vmagents.join(' ')}'

[ -n "$hub" ] || { echo "this hub does not know its own address (NEXTAUTH_URL is empty) — ask the admin" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "run this as root: it installs a service" >&2; exit 1; }
for tool in curl tar install; do
  command -v "$tool" >/dev/null || { echo "$tool is required and not installed" >&2; exit 1; }
done

system=$(uname -s)
arch=$(uname -m)
case "$system" in
  Linux)
    case "$arch" in
      x86_64|amd64) platform=linux-amd64 ;;
      aarch64|arm64) platform=linux-arm64 ;;
      *) echo "no agent for Linux on $arch — CMD builds amd64 and arm64" >&2; exit 1 ;;
    esac
    installer=install.sh
    beside="cmd-agent.service cmd-agent.timer cmd-vmagent.service vmagent-scrape.yml install-node-exporter.sh install-hw-exporters.sh setup-terminal.sh"
    ;;
  Darwin)
    # A Mac takes the same binary and the same enrolment, with launchd in place of systemd — so the only
    # difference here is which installer and which job files travel with it.
    case "$arch" in
      arm64) platform=darwin-arm64 ;;
      x86_64) platform=darwin-amd64 ;;
      *) echo "no agent for macOS on $arch" >&2; exit 1 ;;
    esac
    installer=install-macos.sh
    beside="com.command-center.agent.plist com.command-center.agent-power.plist vmagent-scrape.yml"
    ;;
  *)
    echo "this command installs the agent on Linux and macOS; on Windows use install.ps1 (Settings → Agents)" >&2
    exit 1
    ;;
esac

case " $available " in
  *" $platform "*) ;;
  *) echo "this hub has no agent binary for $platform yet — on the hub, run agent/build.sh all" >&2; exit 1 ;;
esac

tmp=$(mktemp -d /tmp/cmd-agent-install.XXXXXX)
trap 'rm -rf "$tmp"' EXIT INT TERM
mkdir -p "$tmp/dist"

fetch() { # $1 what the hub calls it, $2 where it lands
  curl -fsSL --proto '=https' --tlsv1.2 -o "$2" "$hub/install/$1" 2>/dev/null \\
    || curl -fsSL -o "$2" "$hub/install/$1"
}

echo "fetching the agent from $hub …"
fetch "cmd-agent-$platform" "$tmp/dist/cmd-agent-$platform"
for f in "$installer" $beside; do
  fetch "$f" "$tmp/$f"
done

# The checksum travels the same connection as the binary, so this catches a torn download, not a tampered
# one — TLS is what answers for the second. Said plainly because a checksum presented as a signature is
# worse than none.
if sum=$(curl -fsSL "$hub/install/cmd-agent-$platform.sha256" 2>/dev/null) && [ -n "$sum" ]; then
  # sha256sum on Linux, shasum on a Mac — the same answer from whichever tool this system has
  if command -v sha256sum >/dev/null; then
    echo "$sum  $tmp/dist/cmd-agent-$platform" | sha256sum -c - >/dev/null \\
      || { echo "the download does not match the hub's checksum — try again" >&2; exit 1; }
  elif command -v shasum >/dev/null; then
    echo "$sum  $tmp/dist/cmd-agent-$platform" | shasum -a 256 -c - >/dev/null \\
      || { echo "the download does not match the hub's checksum — try again" >&2; exit 1; }
  fi
fi

# dist/ holds the binary under the name install.sh looks for: cmd-agent-<version>-<platform>
version=$("$tmp/dist/cmd-agent-$platform" version 2>/dev/null || echo 0.0.0)
mv "$tmp/dist/cmd-agent-$platform" "$tmp/dist/cmd-agent-$version-$platform"
chmod 755 "$tmp/dist/cmd-agent-$version-$platform"

# metrics are optional: a hub without vmagent in dist/ still installs the agent, and install.sh says so
case " $vmagents " in
  *" $platform "*)
    if fetch "vmagent-$platform" "$tmp/dist/vmagent-$platform"; then
      vmversion=$(curl -fsSL "$hub/install/vmagent-$platform.version" 2>/dev/null || echo v0)
      mv "$tmp/dist/vmagent-$platform" "$tmp/dist/vmagent-$vmversion-$platform"
      chmod 755 "$tmp/dist/vmagent-$vmversion-$platform"
    fi
    ;;
esac

chmod 755 "$tmp/$installer"
cd "$tmp"
exec "./$installer" --hub "$hub" "$@"
`
}
