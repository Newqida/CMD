import { agentHubUrl } from '@/lib/hubUrl'
import { bundleState, LINUX_FILES, type Platform } from '@/lib/agentBundle'

// GET /install — the one command stage 4 asks for:
//
//   curl -fsSL https://<hub>/install | sh -s -- --token cmd-enrol-…
//
// What comes back is a bootstrap, not an installer. It fetches the agent folder's files from this hub into
// a temporary directory and runs agent/install.sh, which stays the only place that knows what installing
// means — a second copy of that knowledge inside a template string here would drift within a month.
//
// Public on purpose: there is no secret in it. The enrolment token is the secret, it is typed by whoever
// runs the command, and without it nothing is enrolled. The hub address is taken from the settings (lib/hubUrl.ts) and
// never from the Host header, which the caller controls.
export const dynamic = 'force-dynamic'

export async function GET() {
  const hub = agentHubUrl()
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
#   …                                           | sh -s -- --update      (already enrolled: new files, same settings)
#
# Every option is passed through to install.sh untouched; --hub is filled in for you.
set -eu

hub='${hub}'
# An update asks where this server already talks to its hub: the agents' own address, inside the tunnel when
# there is one. A server in another network cannot reach the name above, and that address is checked against
# the hub's own CA, which the server has held since it enrolled.
ca=''
state=/var/lib/cmd-agent
get() { curl -fsSL \${ca:+--cacert "$ca"} "$@"; }
if [ -n "\${CMD_AGENT_HUB:-}" ]; then hub="$CMD_AGENT_HUB"; fi
case " $* " in *' --update '*)
  if [ -s "$state/hub-mtls-url" ] && [ -s "$state/hub-ca.crt" ]; then
    own=$(head -1 "$state/hub-mtls-url"); own=\${own%/}
    if curl -fsS -m 15 --cacert "$state/hub-ca.crt" -o /dev/null "$own/install" 2>/dev/null; then
      hub="$own"; ca="$state/hub-ca.crt"
    fi
  fi ;;
esac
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
    beside="${LINUX_FILES.join(' ')}"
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

# /tmp is mounted noexec on hardened servers, and what is fetched here has to run: the first place where it can
tmp=''
trap '[ -z "$tmp" ] || rm -rf "$tmp"' EXIT INT TERM
for base in /tmp /var/tmp /opt; do
  tmp=$(mktemp -d "$base/cmd-agent-install.XXXXXX" 2>/dev/null) || continue
  printf '#!/bin/sh\nexit 0\n' > "$tmp/try" && chmod 755 "$tmp/try"
  "$tmp/try" 2>/dev/null && break
  rm -rf "$tmp"; tmp=''
done
[ -n "$tmp" ] || { echo "nothing may be run from /tmp, /var/tmp or /opt on this machine" >&2; exit 1; }
rm -f "$tmp/try"
mkdir -p "$tmp/dist"

fetch() { # $1 what the hub calls it, $2 where it lands
  get --proto '=https' --tlsv1.2 -o "$2" "$hub/install/$1" 2>/dev/null \\
    || get -o "$2" "$hub/install/$1"
}

echo "fetching the agent from $hub …"
# first, so that a hub updated in the middle of this leaves a server that looks behind, not one that looks done
get -o "$tmp/revision" "$hub/install/$platform.revision" 2>/dev/null || rm -f "$tmp/revision"
fetch "cmd-agent-$platform" "$tmp/dist/cmd-agent-$platform"
for f in "$installer" $beside; do
  fetch "$f" "$tmp/$f"
done

# The checksum travels the same connection as the binary, so this catches a torn download, not a tampered
# one — TLS is what answers for the second. Said plainly because a checksum presented as a signature is
# worse than none.
if sum=$(get "$hub/install/cmd-agent-$platform.sha256" 2>/dev/null) && [ -n "$sum" ]; then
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
chmod 755 "$tmp/dist/cmd-agent-$platform"
version=$("$tmp/dist/cmd-agent-$platform" version) || { echo "the downloaded agent does not run on this machine — nothing was changed" >&2; exit 1; }
mv "$tmp/dist/cmd-agent-$platform" "$tmp/dist/cmd-agent-$version-$platform"
chmod 755 "$tmp/dist/cmd-agent-$version-$platform"

# metrics are optional: a hub without vmagent in dist/ still installs the agent, and install.sh says so
case " $vmagents " in
  *" $platform "*)
    if fetch "vmagent-$platform" "$tmp/dist/vmagent-$platform"; then
      vmversion=$(get "$hub/install/vmagent-$platform.version" 2>/dev/null || echo v0)
      mv "$tmp/dist/vmagent-$platform" "$tmp/dist/vmagent-$vmversion-$platform"
      chmod 755 "$tmp/dist/vmagent-$vmversion-$platform"
    fi
    ;;
esac

chmod 755 "$tmp/$installer"
cd "$tmp"
# not exec: the trap above has 30 MB to take away afterwards, and an exec would skip it
"./$installer" --hub "$hub" "$@"
`
}
