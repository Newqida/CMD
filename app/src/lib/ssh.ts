// SSH from cc-app to the two machines it manages, through forced-command keys:
//   host    — the Proxmox server: /host-shutdown-key → cc-host-cmd (cc-ping, cc-shutdown, fan control)
//   gateway — the site gateway: /firewall-key → cc-firewall-cmd (firewall lists, banlist, custom rules)
// The wrapper on the target decides what the key may run; the command here is only its argument.
// One place for the key paths, ssh options and the destination (host ip / gateway.sshHost from the site).

import { spawn } from 'child_process'
import { loadInventory } from '@/lib/inventory'

export type SshTarget = 'host' | 'gateway'

// Host keys are remembered on first contact (accept-new) and checked on every later call: a changed key —
// another machine answering on that address — makes ssh refuse. The file is shared with cc-terminal and
// cc-runner (./data/ssh on the Docker host).
const KNOWN_HOSTS = process.env.SSH_KNOWN_HOSTS ?? '/ssh/known_hosts'

const KEYS: Record<SshTarget, string> = {
  host: process.env.HOST_KEY_PATH ?? '/host-shutdown-key/id_ed25519',
  gateway: process.env.FIREWALL_KEY_PATH ?? '/firewall-key/id_ed25519',
}

export function sshDestination(target: SshTarget): string {
  const inv = loadInventory()
  return target === 'host' ? `root@${inv.host.ip}` : inv.gateway.sshHost
}

/** ssh argv for a target; `--` keeps a destination that starts with "-" from being read as an option. */
export function sshArgs(target: SshTarget, cmd: string): string[] {
  return [
    '-i', KEYS[target],
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile=${KNOWN_HOSTS}`,
    '-o', 'HashKnownHosts=no',
    '-o', 'ConnectTimeout=5',
    '-o', 'BatchMode=yes',
    '--', sshDestination(target), cmd,
  ]
}

export interface SshResult { ok: boolean; stdout: string; stderr: string; code: number | null }

/** Runs one command and collects its output. stdin — data for the wrapper (e.g. rules as base64). */
export function sshRun(target: SshTarget, cmd: string, opts: { stdin?: string; timeoutMs?: number } = {}): Promise<SshResult> {
  return new Promise((resolve) => {
    const proc = spawn('ssh', sshArgs(target, cmd), { timeout: opts.timeoutMs ?? 30_000 })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    proc.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
    // the first contact with a machine announces its host key — noise, not an error
    const clean = () => stderr.replace(/^Warning: Permanently added.*\n?/gm, '')
    proc.on('close', (code) => resolve({ ok: code === 0, stdout, stderr: clean(), code }))
    proc.on('error', (e) => resolve({ ok: false, stdout, stderr: e.message, code: -1 }))
    if (opts.stdin !== undefined) proc.stdin.write(opts.stdin)
    proc.stdin.end()
  })
}

// Host power-off is an opt-in of one install (HOST_SHUTDOWN_ENABLED=1 in .env), not a default feature: the same key
// also drives fan control, so having the key is not enough.
export function hostShutdownEnabled(): boolean {
  return process.env.HOST_SHUTDOWN_ENABLED === '1'
}
