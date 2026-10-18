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

import { sshRun, type SshResult } from '@/lib/ssh'


export type FwResult = SshResult

// Runs `ssh <opts> gateway <subcmd> [arg]`. Returns {ok,stdout,stderr,code}.
// arg is sanitised on the wrapper side (regex), but shell metacharacters are blocked here as well —
// in case someone replaces the wrapper.
export async function runFirewall(sub: string, arg?: string): Promise<FwResult> {
  // Only a-z0-9-. for sub. IPv4/CIDR-like for arg. Anything else is an error.
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(sub)) return { ok: false, stdout: '', stderr: `invalid sub: ${sub}`, code: -1 }
  if (arg !== undefined && !/^[0-9./]{1,32}$/.test(arg)) return { ok: false, stdout: '', stderr: `invalid arg: ${arg}`, code: -1 }
  return sshRun('gateway', arg !== undefined ? `${sub} ${arg}` : sub)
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
