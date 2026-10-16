// Firewall client — SSH → gateway through the forced-command wrapper /usr/local/bin/cc-firewall-cmd.
//
// Key: /firewall-key/id_ed25519 (bind mount of firewall-key in the project folder).
// The key is authorised ONLY with the command `cc-firewall-cmd` in authorized_keys — an arbitrary shell
// is impossible. The wrapper validates the subcommand + args (IPv4/CIDR regex).
//
// Subcommands (see /usr/local/bin/cc-firewall-cmd):
//   list                  — iptables -nvL for all chains
//   scripts               — the files listed in SCRIPTS on the gateway, with delimiters
//   banlist-get           — cat banlist.txt
//   banlist-add <ip|cidr> — validates, adds to the file + iptables -I INPUT DROP
//   banlist-remove <ip>   — removes from the file + iptables -D INPUT (all matches)

import { spawn } from 'child_process'
import { loadInventory } from '@/lib/inventory'

// gateway for the Firewall tab — site.json → gateway.sshHost
const gwHost = () => loadInventory().gateway.sshHost
const KEY_PATH = process.env.FIREWALL_KEY_PATH ?? '/firewall-key/id_ed25519'
const SSH_OPTS = [
  '-i', KEY_PATH,
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'UserKnownHostsFile=/dev/null',
  '-o', 'ConnectTimeout=5',
  '-o', 'BatchMode=yes',
]

export interface FwResult {
  ok:      boolean
  stdout:  string
  stderr:  string
  code:    number | null
}

// Runs `ssh <opts> gateway <subcmd> [arg]`. Returns {ok,stdout,stderr,code}.
// arg is sanitised on the wrapper side (regex), but shell metacharacters are blocked here as well —
// in case someone replaces the wrapper.
export function runFirewall(sub: string, arg?: string): Promise<FwResult> {
  return new Promise((resolve) => {
    // Only a-z0-9-. for sub. IPv4/CIDR-like for arg. Anything else is an error.
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(sub)) {
      resolve({ ok: false, stdout: '', stderr: `invalid sub: ${sub}`, code: -1 })
      return
    }
    if (arg !== undefined && !/^[0-9./]{1,32}$/.test(arg)) {
      resolve({ ok: false, stdout: '', stderr: `invalid arg: ${arg}`, code: -1 })
      return
    }

    const cmd = arg !== undefined ? `${sub} ${arg}` : sub
    const ssh = spawn('ssh', [...SSH_OPTS, gwHost(), cmd])
    let stdout = ''
    let stderr = ''
    ssh.stdout.on('data', d => { stdout += d.toString() })
    ssh.stderr.on('data', d => { stderr += d.toString() })
    ssh.on('close', code => {
      resolve({ ok: code === 0, stdout, stderr, code })
    })
    ssh.on('error', e => {
      resolve({ ok: false, stdout, stderr: e.message, code: -1 })
    })
  })
}

// Parses the `banlist-get` output into an IP/CIDR array. Skips empty lines and comments.
export function parseBanlist(raw: string): string[] {
  return raw
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
}

// Parses the `scripts` output into { path → content } using the delimiter "===FILE=== <path>".
export function parseScripts(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = raw.split('\n')
  let curKey: string | null = null
  let buf: string[] = []
  for (const line of lines) {
    const m = line.match(/^===FILE===\s+(.+)$/)
    if (m) {
      if (curKey) out[curKey] = buf.join('\n').replace(/\n+$/, '')
      curKey = m[1].trim()
      buf = []
    } else if (curKey) {
      buf.push(line)
    }
  }
  if (curKey) out[curKey] = buf.join('\n').replace(/\n+$/, '')
  return out
}
