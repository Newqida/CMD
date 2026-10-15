// Firewall client — SSH → шлюз через forced-command wrapper /usr/local/bin/cc-firewall-cmd.
//
// Ключ: /firewall-key/id_ed25519 (bind mount из /opt/command-center/firewall-key на CMD).
// Ключ авторизован ТОЛЬКО с командой `cc-firewall-cmd` в authorized_keys — произвольный shell
// невозможен. Wrapper валидирует subcommand + args (IPv4/CIDR regex).
//
// Подкоманды (см. /usr/local/bin/cc-firewall-cmd):
//   list                  — iptables -nvL по всем цепочкам
//   scripts               — cat rc.firewall / rc.vlan* / banlist.txt с delimiter'ами
//   banlist-get           — cat banlist.txt
//   banlist-add <ip|cidr> — валидирует, добавляет в файл + iptables -I INPUT DROP
//   banlist-remove <ip>   — убирает из файла + iptables -D INPUT (все матчи)

import { spawn } from 'child_process'
import { loadInventory } from '@/lib/inventory'

// шлюз для вкладки Firewall — site.json → gateway.sshHost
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

// Запускает `ssh <opts> gateway <subcmd> [arg]`. Возвращает {ok,stdout,stderr,code}.
// arg санитизируется на стороне wrapper'а (regex), но здесь ещё блокируем shell-мета
// символы — на случай если вдруг обёртку кто-то заменит.
export function runFirewall(sub: string, arg?: string): Promise<FwResult> {
  return new Promise((resolve) => {
    // Только a-z0-9-. для sub. IPv4/CIDR-like для arg. Всё остальное — ошибка.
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

// Парсит `banlist-get` output в массив IP/CIDR. Пропускает пустые строки и комментарии.
export function parseBanlist(raw: string): string[] {
  return raw
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
}

// Парсит `scripts` output в { path → content } используя delimiter "===FILE=== <path>".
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
