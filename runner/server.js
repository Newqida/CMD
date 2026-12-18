// cc-runner — runs what an admin starts from CMD: saved bash scripts and Ansible playbooks.
//
// Why a separate container: a script is arbitrary code. In cc-app it would see every app secret
// (session key, database password, Proxmox and Cloudflare tokens). Here the process environment holds
// only RUNNER_TOKEN, and every job starts with a clean environment (PATH, HOME, LANG).
//
// API (internal docker network only, never published): POST /run with header x-runner-token and JSON
//   { kind: 'script', content: '<bash>' }   — timeout 60 s
//   { kind: 'ansible', name: '<playbook>' } — timeout 30 min, name = [a-z][a-z0-9-]*
// The answer is the job's stdout+stderr as text, the last line `[exit: N]`. Closing the request kills the job.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.RUNNER_PORT ?? 3002)
const TOKEN = process.env.RUNNER_TOKEN ?? ''
const ANSIBLE_DIR = process.env.ANSIBLE_DIR ?? '/runner/ansible'
// The site's own inventory. In the container it is mounted over inventory.yml; natively ANSIBLE_DIR is
// rebuilt on every update, so the site keeps its file beside .env and environment.sh names it here.
const INVENTORY = process.env.ANSIBLE_INVENTORY_FILE || join(ANSIBLE_DIR, 'inventory.yml')
// Where host keys are remembered. Unset in the container: ansible.cfg names /ssh/known_hosts, shared with
// cc-app and cc-terminal. Natively the runner is an account of its own that cannot write data/ssh, so it
// keeps its own file in its home — and that path has to reach ssh, which only the arguments can do.
const KNOWN_HOSTS = process.env.SSH_KNOWN_HOSTS
const MAX_BODY = 256 * 1024
const PLAYBOOK_RE = /^[a-z][a-z0-9-]{0,63}$/
const LIMITS = { script: 60_000, ansible: 30 * 60_000 }

if (TOKEN.length < 16) { console.error('[fatal] RUNNER_TOKEN (16+ chars) is required'); process.exit(1) }
// the token is not needed in any child: drop it from what jobs could inherit
delete process.env.RUNNER_TOKEN

// The SSH key jobs log in with: mounted at /ansible-keys in the container; natively systemd hands it over as a
// credential (cmd-runner.service, LoadCredential), because the runner's account cannot read the file itself.
const SSH_KEY = [process.env.CREDENTIALS_DIRECTORY && join(process.env.CREDENTIALS_DIRECTORY, 'ssh-key'), '/ansible-keys/id_ed25519']
  .find(p => p && existsSync(p))

const cleanEnv = (extra = {}) => ({ PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: process.env.HOME ?? '/home/runner', LANG: 'C.UTF-8', ...(SSH_KEY ? { CMD_SSH_KEY: SSH_KEY } : {}), ...extra })

function authorized(req) {
  const got = Buffer.from(String(req.headers['x-runner-token'] ?? '')), want = Buffer.from(TOKEN)
  return got.length === want.length && timingSafeEqual(got, want)
}

function readJson(req) {
  return new Promise((resolve) => {
    let size = 0; const parts = []
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { req.destroy(); resolve(null) } else parts.push(c) })
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))) } catch { resolve(null) } })
    req.on('error', () => resolve(null))
  })
}

function prepare(job) {
  if (job?.kind === 'script' && typeof job.content === 'string' && job.content.length > 0) {
    const dir = mkdtempSync(join(tmpdir(), 'job-'))
    const file = join(dir, 'script.sh')
    writeFileSync(file, job.content, { mode: 0o700 })
    return { cmd: 'bash', args: [file], cwd: dir, env: cleanEnv(), cleanup: () => rmSync(dir, { recursive: true, force: true }), limit: LIMITS.script }
  }
  if (job?.kind === 'ansible' && typeof job.name === 'string' && PLAYBOOK_RE.test(job.name)) {
    // The key goes in as ANSIBLE_PRIVATE_KEY_FILE rather than in the inventory: a path written there is a
    // container's path (/ansible-keys), which a native install does not have.
    const env = { ANSIBLE_FORCE_COLOR: 'false', ANSIBLE_STDOUT_CALLBACK: 'default', PYTHONUNBUFFERED: '1' }
    if (SSH_KEY) env.ANSIBLE_PRIVATE_KEY_FILE = SSH_KEY
    if (KNOWN_HOSTS) env.ANSIBLE_SSH_ARGS = `-o ControlMaster=auto -o ControlPersist=60s -o UserKnownHostsFile=${KNOWN_HOSTS} -o StrictHostKeyChecking=accept-new -o HashKnownHosts=no`
    return {
      cmd: 'ansible-playbook', args: ['-i', INVENTORY, join(ANSIBLE_DIR, 'playbooks', `${job.name}.yml`)],
      cwd: ANSIBLE_DIR, env: cleanEnv(env),
      cleanup: () => {}, limit: LIMITS.ansible,
    }
  }
  return null
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return }
  if (req.method !== 'POST' || req.url !== '/run') { res.writeHead(404); res.end(); return }
  if (!authorized(req)) { res.writeHead(403); res.end('forbidden'); return }
  const job = prepare(await readJson(req))
  if (!job) { res.writeHead(400); res.end('bad job'); return }

  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' })
  const proc = spawn(job.cmd, job.args, { cwd: job.cwd, env: job.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const killGroup = () => { if (proc.pid && proc.exitCode === null) { try { process.kill(-proc.pid, 'SIGTERM') } catch { /* gone */ } } }
  const timer = setTimeout(() => { res.write(`\n[timeout after ${job.limit / 1000}s]`); killGroup() }, job.limit)
  const out = (c) => { if (!res.writableEnded) res.write(c) }
  proc.stdout.on('data', out)
  proc.stderr.on('data', out)
  let finished = false
  const end = (line) => { if (finished) return; finished = true; clearTimeout(timer); job.cleanup(); if (!res.writableEnded) res.end(line) }
  proc.on('close', (code) => end(`\n[exit: ${code ?? '?'}]`))
  proc.on('error', (err) => end(`\n[error: ${err.message}]`))
  // the caller went away (browser closed, cancel) — stop the whole process group
  res.on('close', () => { if (!finished) killGroup() })
})
// 0.0.0.0 is the internal network in a container; without Docker it would be every network this machine
// is on, and only the application ever calls the runner — so a native install binds the loopback.
const BIND = process.env.RUNNER_BIND ?? '0.0.0.0'
server.listen(PORT, BIND, () => console.log(`[boot] cc-runner on ${BIND}:${PORT}`))
