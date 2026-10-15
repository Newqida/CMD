// Ansible runner for CMD. Spawns ansible-playbook + parses the header comments.
//
// Folder (inside the container):
//   /app/ansible/
//     ansible.cfg
//     inventory.yml
//     playbooks/*.yml
//
// Security: a whitelist regex for the playbook name — only `[a-z][a-z0-9-]*`. No
// path from the user — only a file name without .yml. Path traversal is impossible.

import { readdir, readFile } from 'fs/promises'
import { spawn, ChildProcess } from 'child_process'
import path from 'path'

const ANSIBLE_DIR    = process.env.ANSIBLE_DIR ?? '/app/ansible'
const PLAYBOOKS_DIR  = path.join(ANSIBLE_DIR, 'playbooks')
const INVENTORY_PATH = path.join(ANSIBLE_DIR, 'inventory.yml')

const PLAYBOOK_NAME_RE = /^[a-z][a-z0-9-]*$/

export interface Playbook {
  name:        string    // file name without .yml, safe to pass to the API
  title:       string    // from "# name: ..." (fallback: name)
  description: string    // from "# description: ..." (fallback: '')
}

export async function listPlaybooks(): Promise<Playbook[]> {
  let files: string[]
  try {
    files = await readdir(PLAYBOOKS_DIR)
  } catch {
    return []
  }
  const ymls = files.filter(f => f.endsWith('.yml') && f !== 'README.md')
  const items = await Promise.all(ymls.map(async f => {
    const raw = await readFile(path.join(PLAYBOOKS_DIR, f), 'utf-8').catch(() => '')
    const lines = raw.split('\n', 5)
    const name = f.replace(/\.yml$/, '')
    const nameHdr = lines.find(l => l.startsWith('# name:'))?.slice('# name:'.length).trim()
    const descHdr = lines.find(l => l.startsWith('# description:'))?.slice('# description:'.length).trim()
    return {
      name,
      title:       nameHdr || name,
      description: descHdr || '',
    }
  }))
  return items.sort((a, b) => a.name.localeCompare(b.name))
}

export function isValidPlaybookName(name: string): boolean {
  return PLAYBOOK_NAME_RE.test(name) && name.length <= 64
}

export interface RunHandle {
  proc:   ChildProcess
  cancel: () => void
}

export function runPlaybook(name: string): RunHandle {
  const file = path.join(PLAYBOOKS_DIR, `${name}.yml`)
  const proc = spawn(
    'ansible-playbook',
    ['-i', INVENTORY_PATH, file],
    {
      cwd: ANSIBLE_DIR,
      env: {
        ...process.env,
        // Make ansible-core behave predictably in a non-TTY container.
        ANSIBLE_FORCE_COLOR: 'false',
        ANSIBLE_STDOUT_CALLBACK: 'default',
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  return {
    proc,
    cancel: () => {
      // SIGTERM the group — ansible-playbook forks SSH children, all of them must go.
      if (proc.pid) {
        try { process.kill(-proc.pid, 'SIGTERM') } catch { /* already dead */ }
      }
      try { proc.kill('SIGTERM') } catch { /* already dead */ }
    },
  }
}
