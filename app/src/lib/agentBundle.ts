// What the hub hands a server that is being set up: the agent binary, the units, the installer itself.
//
// Until now installing meant copying the agent folder to the machine by hand. Stage 4 of the platform plan
// asks for one command instead, which means the hub has to serve those files — and the installer stays the
// one in agent/install.sh rather than a second copy of the same knowledge inside a template string. The
// bootstrap the hub serves only fetches the files and runs that installer.
//
// Nothing here takes a path from a request. A request names one of the keys below and nothing else: a file
// server that accepts a path is a file server that eventually serves /etc/shadow.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'

/** The agent folder as the app sees it (docker-compose mounts it read-only). */
export const agentDir = (): string => process.env.AGENT_DIR ?? '/agent-src'

export const PLATFORMS = [
  'linux-amd64',
  'linux-arm64',
  'windows-amd64',
  'darwin-arm64',
  'darwin-amd64',
] as const
export type Platform = (typeof PLATFORMS)[number]

/** The files beside the installer that it needs: units, the scrape template, and itself. */
const PLAIN_FILES: Record<string, { file: string; type: string }> = {
  'install.sh': { file: 'install.sh', type: 'text/x-shellscript; charset=utf-8' },
  'install.ps1': { file: 'install.ps1', type: 'text/plain; charset=utf-8' },
  'cmd-agent.service': { file: 'cmd-agent.service', type: 'text/plain; charset=utf-8' },
  'cmd-agent.timer': { file: 'cmd-agent.timer', type: 'text/plain; charset=utf-8' },
  // the disks, every two minutes (agent/disks.go)
  'cmd-agent-disks.service': { file: 'cmd-agent-disks.service', type: 'text/plain; charset=utf-8' },
  'cmd-agent-disks.timer': { file: 'cmd-agent-disks.timer', type: 'text/plain; charset=utf-8' },
  // a collector's reader of the site's sources (agent/sources.go)
  'cmd-agent-sources.service': { file: 'cmd-agent-sources.service', type: 'text/plain; charset=utf-8' },
  'cmd-vmagent.service': { file: 'cmd-vmagent.service', type: 'text/plain; charset=utf-8' },
  'vmagent-scrape.yml': { file: 'vmagent-scrape.yml', type: 'text/plain; charset=utf-8' },
  // the exporter vmagent reads: install.sh runs this itself when nothing answers on 9100
  'install-node-exporter.sh': {
    file: 'install-node-exporter.sh',
    type: 'text/x-shellscript; charset=utf-8',
  },
  // the iron's sensors (ipmi_exporter, smartctl_exporter): install.sh runs this after node_exporter
  'install-hw-exporters.sh': {
    file: 'install-hw-exporters.sh',
    type: 'text/x-shellscript; charset=utf-8',
  },
  // bringing an enrolled server up to date: install.sh puts it there as cmd-agent-update
  'update.sh': { file: 'update.sh', type: 'text/x-shellscript; charset=utf-8' },
  'cmd-agent-update.service': { file: 'cmd-agent-update.service', type: 'text/plain; charset=utf-8' },
  'cmd-agent-update.timer': { file: 'cmd-agent-update.timer', type: 'text/plain; charset=utf-8' },
  // …and starts it when an update was asked for in CMD (agent/selfupdate.go)
  'cmd-agent-update.path': { file: 'cmd-agent-update.path', type: 'text/plain; charset=utf-8' },
  // taking all of it off again (install.sh --uninstall), and connecting a Proxmox host's guests
  'cleanup.sh': { file: 'cleanup.sh', type: 'text/x-shellscript; charset=utf-8' },
  'setup-proxmox.sh': { file: 'setup-proxmox.sh', type: 'text/x-shellscript; charset=utf-8' },
  // letting the web terminal in; install.sh installs it as cmd-agent-setup-terminal and asks before running it
  'setup-terminal.sh': { file: 'setup-terminal.sh', type: 'text/x-shellscript; charset=utf-8' },
  // macOS: its own installer, because launchd is not systemd, and the two jobs it loads
  'install-macos.sh': { file: 'install-macos.sh', type: 'text/x-shellscript; charset=utf-8' },
  'com.command-center.agent.plist': {
    file: 'com.command-center.agent.plist',
    type: 'text/xml; charset=utf-8',
  },
  'com.command-center.agent-power.plist': {
    file: 'com.command-center.agent-power.plist',
    type: 'text/xml; charset=utf-8',
  },
}

/** What travels beside install.sh to a Linux server (the bootstrap at /install fetches exactly these). */
export const LINUX_FILES = [
  'cmd-agent.service', 'cmd-agent.timer', 'cmd-agent-disks.service', 'cmd-agent-disks.timer', 'cmd-vmagent.service', 'vmagent-scrape.yml',
  'install-node-exporter.sh', 'install-hw-exporters.sh', 'setup-terminal.sh',
  'cleanup.sh', 'setup-proxmox.sh', 'update.sh', 'cmd-agent-update.service', 'cmd-agent-update.timer', 'cmd-agent-update.path', 'cmd-agent-sources.service',
] as const

/** A binary is asked for by what it is and which platform, never by its file name with its version in it. */
const BINARY_PREFIXES: Record<string, string> = { 'cmd-agent': 'cmd-agent', vmagent: 'vmagent' }

/**
 * Packages, for a fleet that is managed by whatever already manages packages there — apt, dnf, Ansible's
 * package module. Asked for without a version for the same reason as the binaries: the caller should not
 * have to know which version this hub happens to hold.
 *
 *   /install/cmd-agent-amd64.deb        → dist/cmd-agent_<version>_amd64.deb
 *   /install/cmd-agent-x86_64.rpm       → dist/cmd-agent-<version>-1.el9.x86_64.rpm
 *   /install/cmd-agent-aarch64.rpm      → the same for an arm64 machine
 */
const PACKAGES: Record<string, { match: RegExp; type: string }> = {
  'cmd-agent-amd64.deb': { match: /^cmd-agent_.*_amd64\.deb$/, type: 'application/vnd.debian.binary-package' },
  'cmd-agent-arm64.deb': { match: /^cmd-agent_.*_arm64\.deb$/, type: 'application/vnd.debian.binary-package' },
  'cmd-agent-x86_64.rpm': { match: /^cmd-agent-.*\.x86_64\.rpm$/, type: 'application/x-rpm' },
  'cmd-agent-aarch64.rpm': { match: /^cmd-agent-.*\.aarch64\.rpm$/, type: 'application/x-rpm' },
}

export interface BundleFile {
  /** absolute path inside the agent folder */
  path: string
  /** the name the file keeps when it lands on the server being set up */
  name: string
  type: string
  size: number
}

/**
 * Resolves what a request asked for. Returns null for anything not on the lists above — which includes
 * every form of "../" by construction, since the request never contributes to the path.
 */
export async function bundleFile(key: string): Promise<BundleFile | null> {
  const plain = PLAIN_FILES[key]
  if (plain) {
    const full = path.join(agentDir(), plain.file)
    const size = await sizeOf(full)
    return size === null ? null : { path: full, name: plain.file, type: plain.type, size }
  }

  const pkg = PACKAGES[key]
  if (pkg) {
    const found = await newestIn(path.join(agentDir(), 'dist'), pkg.match)
    if (!found) return null
    const size = await sizeOf(found)
    return size === null ? null : { path: found, name: path.basename(found), type: pkg.type, size }
  }

  const match = new RegExp(`^(cmd-agent|vmagent)-(${PLATFORMS.join('|')})$`).exec(key)
  if (!match) return null
  const [, what, platform] = match
  const found = await binaryFor(BINARY_PREFIXES[what], platform as Platform)
  if (!found) return null
  const size = await sizeOf(found)
  return size === null ? null : {
    path: found,
    name: path.basename(found),
    type: 'application/octet-stream',
    size,
  }
}

/**
 * The newest binary of this kind for this platform in dist/. The version is in the file name, so the
 * listing is read rather than guessed — and a dist/ that was never built simply has nothing, which the
 * caller reports as "build it on the hub first" instead of a broken download.
 */
export async function binaryFor(prefix: string, platform: Platform): Promise<string | null> {
  const dist = path.join(agentDir(), 'dist')
  let entries: string[]
  try {
    entries = await readdir(dist)
  } catch {
    return null
  }
  const suffix = platform === 'windows-amd64' ? `-${platform}.exe` : `-${platform}`
  const names = entries
    .filter((name) => name.startsWith(`${prefix}-`) && name.endsWith(suffix) && !name.endsWith('.sha256'))
    .sort(byVersion)
  const newest = names[names.length - 1]
  return newest ? path.join(dist, newest) : null
}

/** 0.10.0 comes after 0.9.0, which the plain order of letters gets wrong */
const byVersion = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

const sums = new Map<string, { mark: string; sum: string }>()
/** sha256 of a file, remembered until the file changes: vmagent is 23 MB and the agents' list asks often */
async function cachedSum(file: string): Promise<string> {
  const info = await stat(file)
  const mark = `${info.size}:${info.mtimeMs}`
  const known = sums.get(file)
  if (known?.mark === mark) return known.sum
  const sum = await sha256Of(file)
  sums.set(file, { mark, sum })
  return sum
}

/**
 * The name of everything a Linux server is given, taken together: the agent, vmagent, the installer and the
 * files beside it. A version alone would miss an update that only brings a new script. The installer keeps it
 * on the server, the agent reports it, and a server reporting another one is behind (lib/agents.ts).
 * null — no agent was built for that platform.
 */
export async function bundleRevision(platform: Platform): Promise<string | null> {
  const agent = await binaryFor('cmd-agent', platform)
  if (!platform.startsWith('linux-') || !agent) return null
  const whole = createHash('sha256')
  for (const key of [`cmd-agent-${platform}`, `vmagent-${platform}`, 'install.sh', ...LINUX_FILES]) {
    const found = await bundleFile(key)
    whole.update(`${key} ${found ? await cachedSum(found.path) : '-'}\n`)
  }
  return `${versionOf(path.basename(agent))}-${whole.digest('hex').slice(0, 12)}`
}

/** cmd-agent-0.2.0-linux-amd64 → 0.2.0; vmagent-v1.157.0-linux-amd64 → v1.157.0 */
export const versionOf = (name: string): string => /^[a-z-]+?-(v?[0-9][^-]*)-/.exec(name)?.[1] ?? ''

/** What a server is compared with: the revisions this hub hands out now, and the agent's version for a server
 *  that knows no revision (Windows, macOS, a folder copied by hand, anything installed before updates). */
export async function offered(): Promise<{ revisions: string[]; version: string | null }> {
  const revisions: string[] = []
  let version: string | null = null
  for (const platform of PLATFORMS) {
    const agent = await binaryFor('cmd-agent', platform)
    if (agent) version = [version ?? '', versionOf(path.basename(agent))].sort(byVersion)[1] || null
    const rev = await bundleRevision(platform)
    if (rev) revisions.push(rev)
  }
  return { revisions, version }
}

/** Is an agent behind what the hub offers. Nothing to offer, or an agent that never said its version — no. */
export function isBehind(a: { version: string | null; revision: string | null }, hub: { revisions: string[]; version: string | null }): boolean {
  if (a.revision && hub.revisions.length) return !hub.revisions.includes(a.revision)
  if (!a.version || !hub.version || a.version === hub.version) return false
  return byVersion(a.version, hub.version) < 0
}

/** The newest file of a directory matching a pattern; the version is in the name, so the listing decides. */
async function newestIn(dir: string, match: RegExp): Promise<string | null> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return null
  }
  const names = entries.filter((name) => match.test(name) && !name.endsWith('.sha256')).sort(byVersion)
  const newest = names[names.length - 1]
  return newest ? path.join(dir, newest) : null
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    const info = await stat(file)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/** The checksum of a file the hub is about to serve, so the server can tell a truncated download apart
 * from a real one. It travels the same TLS connection as the file, so it is a torn-wire check, not a
 * signature — and the installer says so rather than implying more. */
export async function sha256Of(file: string): Promise<string> {
  const body = await readFile(file)
  return createHash('sha256').update(body).digest('hex')
}

/** A stream, because vmagent is 23 MB and the hub has better uses for its memory. */
export function fileStream(file: string): ReadableStream {
  return Readable.toWeb(createReadStream(file)) as ReadableStream
}

export interface BundleState {
  /** platforms whose agent binary the hub can hand out right now */
  agents: Platform[]
  /** platforms whose vmagent it can hand out (metrics are optional) */
  vmagents: Platform[]
  /** the packages it holds, by the name they are asked for */
  packages: string[]
}

/** What the hub actually has. The install page and the bootstrap both say this out loud: an installer that
 * fails halfway through because the binary was never built is the worst way to find out. */
export async function bundleState(): Promise<BundleState> {
  const agents: Platform[] = []
  const vmagents: Platform[] = []
  for (const platform of PLATFORMS) {
    if (await binaryFor('cmd-agent', platform)) agents.push(platform)
    if (await binaryFor('vmagent', platform)) vmagents.push(platform)
  }
  const packages: string[] = []
  for (const name of Object.keys(PACKAGES)) {
    if (await bundleFile(name)) packages.push(name)
  }
  return { agents, vmagents, packages }
}
