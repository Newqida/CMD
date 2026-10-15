import { NextResponse } from 'next/server'
import { spawn } from 'child_process'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { loadInventory } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

const gwHost = () => loadInventory().gateway.sshHost
const KEY_PATH = process.env.FIREWALL_KEY_PATH ?? '/firewall-key/id_ed25519'
const SSH_OPTS = [
  '-i', KEY_PATH,
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'UserKnownHostsFile=/dev/null',
  '-o', 'ConnectTimeout=5',
  '-o', 'BatchMode=yes',
]

function runWithStdin(cmd: string, stdinData: string): Promise<{
  ok: boolean; stdout: string; stderr: string; code: number | null
}> {
  return new Promise((resolve) => {
    const ssh = spawn('ssh', [...SSH_OPTS, gwHost(), cmd])
    let stdout = ''
    let stderr = ''
    ssh.stdout.on('data', (d) => { stdout += d.toString() })
    ssh.stderr.on('data', (d) => { stderr += d.toString() })
    ssh.on('close', (code) => {
      resolve({ ok: code === 0, stdout, stderr, code })
    })
    ssh.on('error', (e) => {
      resolve({ ok: false, stdout, stderr: e.message, code: -1 })
    })
    ssh.stdin.write(stdinData)
    ssh.stdin.end()
  })
}

// POST /api/firewall/rules/apply — collects enabled rules from the database and sends JSON as
// base64 on stdin to cc-firewall-cmd rules-apply.
export async function POST() {
  const { error } = await requireRole('editor')
  if (error) return error

  const rules = await prisma.firewallRule.findMany({
    where: { enabled: true },
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
    select: {
      srcIp: true,
      dstIp: true,
      proto: true,
      dport: true,
      action: true,
      comment: true,
    },
  })

  const json = JSON.stringify(rules)
  const b64 = Buffer.from(json).toString('base64')

  const result = await runWithStdin('rules-apply', b64)
  if (!result.ok) {
    return NextResponse.json(
      { error: 'apply failed', stderr: result.stderr, code: result.code },
      { status: 500 },
    )
  }
  return NextResponse.json({ ok: true, output: result.stdout, count: rules.length })
}
