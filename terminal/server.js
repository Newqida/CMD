// cc-terminal — WebSocket → SSH bridge for the CMD web terminal.
//
// Auth: the browser's session cookie is handed to cc-app (/api/auth/session), which says who it is and
// what role they have now. This service never holds NEXTAUTH_SECRET: with it, a terminal taken over could
// mint an admin session of its own. Its exchange with cc-app is signed with TERMINAL_TOKEN instead.
//
// SSH: the private key is read once at start from /keys/id_ed25519 (mounted volume).
// The public key must be in ~/.ssh/authorized_keys of every target host.
//
// WS wire format:
//   Client → Server: raw bytes (stdin for the shell). JSON control messages:
//     {"type":"resize", "cols":N, "rows":N}   — pty size update
//   Server → Client: raw bytes (stdout/stderr shell).
//
// URL: /ws/shell?host=<ip>&user=root  (port default 22)
// Auth token — from the cookie automatically.

import { createServer } from 'node:http'
import { readFileSync, appendFileSync } from 'node:fs'
import { URL } from 'node:url'
import { WebSocketServer } from 'ws'
import { Client as SSHClient } from 'ssh2'
import { createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import Docker from 'dockerode'
import { attachConsole, keyReader } from './console.js'

const PORT = parseInt(process.env.TERMINAL_PORT ?? '3001', 10)
// The key of the exchange with cc-app: HMAC-SHA256 of NEXTAUTH_SECRET over "cc-terminal", which is what cc-app
// derives too (app/src/lib/terminal/hosts.ts). install.sh writes it into .env; only a native install, where
// this service reads the application's environment file anyway, still has the secret to derive it from.
const TERMINAL_TOKEN = process.env.TERMINAL_TOKEN
  || (process.env.NEXTAUTH_SECRET ? createHmac('sha256', process.env.NEXTAUTH_SECRET).update('cc-terminal').digest('hex') : '')
const SSH_KEY_PATH = process.env.SSH_KEY_PATH ?? '/keys/id_ed25519'
const SSH_USER_DEFAULT = process.env.SSH_USER ?? 'root'

// Hosts that may be connected to. The whitelist protects against the client substituting
// the host parameter (no SSH to arbitrary IPs from the internet).
// Format: "name:host[:port]", comma-separated. Empty — everything is blocked.
// Example: "gateway:10.0.0.1,proxmox:10.0.0.2:22"
// Machine list: the ALLOWED_HOSTS line from .env + machines added in the UI. The bridge fetches the latter every 30 seconds
// from the app (GET /api/sync/terminal with the shared secret); if the app does not answer, the previous list stays.
const ENV_HOSTS = parseAllowedHosts(process.env.ALLOWED_HOSTS ?? '')
let ALLOWED_HOSTS = new Map(ENV_HOSTS)

// Whitelist of containers for the /logs stream. Same pattern as ALLOWED_HOSTS —
// protects against reading arbitrary docker logs. Format: "name1,name2,..."
// Empty — the feature is disabled.
const ALLOWED_CONTAINERS = new Set(
  (process.env.ALLOWED_CONTAINERS ?? '')
    .split(',').map(s => s.trim()).filter(Boolean),
)

// The same idea for an install without Docker: the services whose journal may be read, by exact name.
// Nothing here is ever passed to a shell — journalctl is started with its arguments as a list, and the
// unit has to be one of these to begin with.
const ALLOWED_UNITS = new Set(
  (process.env.ALLOWED_UNITS ?? '')
    .split(',').map(s => s.trim()).filter(Boolean),
)

// Docker API for logs. Normally the docker-socket-proxy service (DOCKER_HOST=tcp://docker-proxy:2375), which
// allows only GET on containers — no exec, no start/stop, no images. A socket path is the fallback.
const DOCKER_HOST = process.env.DOCKER_HOST ?? ''
const DOCKER_SOCKET = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock'
let docker = null
try {
  const tcp = /^tcp:\/\/([^:/]+):(\d+)$/.exec(DOCKER_HOST)
  docker = tcp ? new Docker({ host: tcp[1], port: Number(tcp[2]) }) : new Docker({ socketPath: DOCKER_SOCKET })
} catch (err) {
  console.warn('[boot] docker init failed:', err.message)
}

function parseAllowedHosts(spec) {
  const map = new Map()
  for (const entry of spec.split(',').map(s => s.trim()).filter(Boolean)) {
    const [name, host, port] = entry.split(':')
    if (name && host) {
      map.set(name, { host, port: port ? parseInt(port, 10) : 22 })
    }
  }
  return map
}

if (!TERMINAL_TOKEN) {
  console.error('[fatal] TERMINAL_TOKEN env is required (./install.sh --update writes it into .env)')
  process.exit(1)
}

let privateKey
try {
  privateKey = readFileSync(SSH_KEY_PATH)
  console.log(`[boot] loaded SSH key: ${SSH_KEY_PATH} (${privateKey.length} bytes)`)
} catch (err) {
  console.error(`[fatal] failed to load SSH key at ${SSH_KEY_PATH}:`, err.message)
  process.exit(1)
}

console.log(`[boot] hosts from env: ${[...ENV_HOSTS.keys()].join(', ') || '(none)'}`)
console.log(`[boot] allowed containers: ${[...ALLOWED_CONTAINERS].join(', ') || '(none — logs disabled)'}`)
console.log(`[boot] allowed units: ${[...ALLOWED_UNITS].join(', ') || '(none — journald logs disabled)'}`)

// -----------------------------------------------------------------------------
// HTTP + WebSocket server
// -----------------------------------------------------------------------------

const httpServer = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    // liveness only: /ws/health is reachable from outside through nginx, so no machine or container names
    res.end(JSON.stringify({ ok: true }))
    return
  }
  res.writeHead(404)
  res.end('not found')
})

// The "terminal for everyone" setting lives in the cc-app database; it is queried over the internal docker network.
// Any error = "no": by default only admins get a shell.
const APP_URL = process.env.APP_URL ?? 'http://app:3000'
// shared with the app: see TERMINAL_TOKEN above and app/src/lib/terminal/hosts.ts
const INTERNAL = { 'x-cmd-internal': TERMINAL_TOKEN }

async function refreshHosts() {
  try {
    const r = await fetch(`${APP_URL}/api/sync/terminal`, { headers: INTERNAL, signal: AbortSignal.timeout(4000) })
    if (!r.ok) return
    const next = new Map()
    for (const h of (await r.json()).hosts ?? []) if (h.alias && h.host) next.set(h.alias, { host: h.host, port: h.port || 22, user: h.user, keyFile: h.keyFile || null })
    for (const [k, v] of ENV_HOSTS) next.set(k, { ...v, user: next.get(k)?.user })   // .env wins
    const before = [...ALLOWED_HOSTS.keys()].sort().join(','), after = [...next.keys()].sort().join(',')
    ALLOWED_HOSTS = next
    if (before !== after) console.log(`[hosts] allowed: ${after || '(none — all blocked)'}`)
  } catch { /* the app is unavailable — keep the previous list */ }
}
refreshHosts()
setInterval(refreshHosts, 30_000).unref()

// session log — in the app database; write errors do not affect the terminal
async function journal(body) {
  try {
    const r = await fetch(`${APP_URL}/api/sync/terminal`, { method: 'POST', headers: { ...INTERNAL, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) })
    return r.ok ? await r.json() : null
  } catch { return null }
}
async function terminalOpenForAll() {
  try {
    const r = await fetch(`${APP_URL}/api/config/terminal-access`, { signal: AbortSignal.timeout(2000) })
    return r.ok && (await r.json()).allUsers === true
  } catch { return false }
}

// Who the cookie belongs to is asked from the app, which alone can open it: the same check its own API
// uses (lib/auth.ts), so a deleted account, a changed password or a changed role count at once.
// Only the session cookies travel, nothing else the browser sent. Any error = no access.
async function sessionOf(cookieHeader) {
  const cookie = String(cookieHeader ?? '').split(';').map(c => c.trim())
    .filter(c => /^(__Secure-|__Host-)?next-auth\.session-token(\.\d+)?=/.test(c)).join('; ')
  if (!cookie) return null
  try {
    const r = await fetch(`${APP_URL}/api/auth/session`, { headers: { cookie }, signal: AbortSignal.timeout(3000) })
    const user = r.ok ? (await r.json())?.user : null
    return user?.role ? { id: user.id ?? null, name: user.name ?? null, role: user.role } : null
  } catch { return null }
}

// WebSocket handshakes only from CMD's own pages: browsers send Origin, and a page on another
// (even sibling) site must not open a shell with the visitor's cookie. Clients without Origin still need the cookie.
function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).hostname === String(req.headers.host ?? '').replace(/:\d+$/, '') } catch { return false }
}

// SSH host keys in the OpenSSH known_hosts format, shared with cc-app and cc-runner (./data/ssh).
// First contact: the key is remembered. Later: a different key (another machine on that address) is refused.
//
// A host is known by its name, not by its name and key type. Once any key of a host is on file, only the
// types on file are offered to it (serverHostKeys) and only a key on file is accepted — otherwise a machine
// in the middle could answer with a type nobody remembered yet (ecdsa where ed25519 was saved) and be taken
// for a first contact. OpenSSH in cc-app saves one type per host, so a host whose saved type this library
// cannot speak is refused with a message rather than quietly trusted under another.
const KNOWN_HOSTS = process.env.SSH_KNOWN_HOSTS ?? '/ssh/known_hosts'
const HOST_KEY_ALGOS = {
  'ssh-ed25519': ['ssh-ed25519'],
  'ecdsa-sha2-nistp256': ['ecdsa-sha2-nistp256'],
  'ecdsa-sha2-nistp384': ['ecdsa-sha2-nistp384'],
  'ecdsa-sha2-nistp521': ['ecdsa-sha2-nistp521'],
  'ssh-rsa': ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'],
}
const hostKeyName = (host, port) => (port === 22 ? host : `[${host}]:${port}`)
function knownHostKeys(name) {
  let lines = []
  try { lines = readFileSync(KNOWN_HOSTS, 'utf8').split('\n') } catch { /* no file yet */ }
  return lines.map(l => l.trim().split(/\s+/))
    .filter(f => f.length >= 3 && !f[0].startsWith('#') && !f[0].startsWith('@') && f[0].split(',').includes(name))
    .map(f => ({ type: f[1], blob: f[2] }))
}
// The host key algorithms to offer a host: those of its saved keys, or null when nothing is saved yet
// (first contact, the library's defaults). An empty list means saved keys exist but none can be checked here.
function hostKeyAlgorithms(name) {
  const known = knownHostKeys(name)
  if (!known.length) return null
  return [...new Set(known.flatMap(k => HOST_KEY_ALGOS[k.type] ?? []))]
}
function hostKeyOk(host, port, key) {
  const name = hostKeyName(host, port)
  const type = key.subarray(4, 4 + key.readUInt32BE(0)).toString()
  const blob = key.toString('base64')
  const known = knownHostKeys(name)
  if (known.length) {
    const ok = known.some(k => k.type === type && k.blob === blob)
    if (!ok) console.warn(`[ssh] host key of ${name} (${type}) does not match the one on file — refused (remove its line from data/ssh/known_hosts if the change is expected)`)
    return ok
  }
  try { appendFileSync(KNOWN_HOSTS, `${name} ${type} ${blob}\n`, { mode: 0o600 }); console.log(`[ssh] remembered host key of ${name} (${type})`) }
  catch (err) { console.warn('[ssh] cannot save known_hosts:', err.message) }
  return true
}

// Limits so one account cannot exhaust this shared process: a frame is keystrokes or a paste (1 MiB is plenty),
// a few tabs per person, a ceiling for everyone together.
const MAX_FRAME = 1024 * 1024
const MAX_PER_USER = 8
const MAX_TOTAL = 64
const wss     = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME })   // /shell
const wssLogs = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME })   // /logs
const wssConsole = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME }) // /console, see console.js
const openByUser = new Map()
let openTotal = 0

function claimSlot(user) {
  const n = openByUser.get(user) ?? 0
  if (n >= MAX_PER_USER || openTotal >= MAX_TOTAL) return false
  openByUser.set(user, n + 1); openTotal++
  return true
}
function releaseSlot(user) {
  const n = (openByUser.get(user) ?? 1) - 1
  if (n > 0) openByUser.set(user, n); else openByUser.delete(user)
  openTotal = Math.max(0, openTotal - 1)
}

httpServer.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost')
  if (!['/shell', '/logs', '/console'].includes(url.pathname)) {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy()
    return
  }
  if (!sameOrigin(req)) {
    console.warn('[auth] foreign origin refused:', req.headers.origin)
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy()
    return
  }
  const session = await sessionOf(req.headers.cookie)
  if (!session) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy()
    return
  }
  const role = session.role
  // Shell = root SSH to hosts — admin only, unless the owner opened it to editors. Never to a viewer: that role
  // is read-only, and a root shell would undo every other limit it has. Logs are read-only, for every role.
  const shellAllowed = role === 'admin' || (role === 'editor' && await terminalOpenForAll())
  if (url.pathname === '/shell' && !shellAllowed) {
    console.warn('[auth] shell denied for role', role)
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy()
    return
  }
  // the command line of a switch: an admin, and the app says which switches this one runs
  if (url.pathname === '/console' && role !== 'admin') {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy()
    return
  }
  const user = String(session.id ?? session.name ?? 'unknown')
  if (!claimSlot(user)) {
    console.warn('[limit] too many terminal connections for', user)
    socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); socket.destroy()
    return
  }
  socket.once('close', () => releaseSlot(user))
  if (url.pathname === '/shell') {
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req, session))
  } else if (url.pathname === '/console') {
    wssConsole.handleUpgrade(req, socket, head, ws => wssConsole.emit('connection', ws, req, session))
  } else {
    wssLogs.handleUpgrade(req, socket, head, ws => wssLogs.emit('connection', ws, req, session))
  }
})

wss.on('connection', (ws, req, session) => {
  const url = new URL(req.url, 'http://localhost')
  const hostAlias = url.searchParams.get('host') ?? ''
  const target = ALLOWED_HOSTS.get(hostAlias)
  if (!target) {
    ws.send(`\x1b[31mHost "${hostAlias}" not in allow-list\x1b[0m\r\n`)
    ws.close(4404, 'host not allowed')
    return
  }

  // the user is set per machine; the URL parameter is only used for .env machines without their own user
  const user = target.user ?? url.searchParams.get('user') ?? SSH_USER_DEFAULT
  console.log(`[ws] ${session.name ?? '?'} → ${user}@${hostAlias} (${target.host}:${target.port})`)
  const entry = journal({ event: 'start', username: session.name ?? '?', alias: hostAlias, target: `${user}@${target.host}:${target.port}` })

  const ssh = new SSHClient()
  let stream = null

  ssh.on('ready', () => {
    ssh.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, s) => {
      if (err) {
        ws.send(`\x1b[31mshell request failed: ${err.message}\x1b[0m\r\n`)
        ws.close(4500, 'shell request failed'); ssh.end(); return
      }
      stream = s
      stream.on('data', chunk => {
        if (ws.readyState === ws.OPEN) ws.send(chunk)
      })
      stream.stderr.on('data', chunk => {
        if (ws.readyState === ws.OPEN) ws.send(chunk)
      })
      stream.on('close', () => {
        ws.close(1000, 'shell exit')
        ssh.end()
      })
    })
  })

  ssh.on('error', err => {
    ws.send(`\x1b[31mSSH error: ${err.message}\x1b[0m\r\n`)
    ws.close(4500, 'ssh error')
  })

  ssh.on('close', () => {
    if (ws.readyState === ws.OPEN) ws.close(1000, 'ssh closed')
  })

  // a machine may have its own key in /keys (terminal-keys/); the name is checked again here — no paths
  let key = privateKey
  if (target.keyFile) {
    if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(target.keyFile) || target.keyFile.endsWith('.pub')) {
      ws.send('\x1b[31mInvalid key file name\x1b[0m\r\n'); ws.close(4400, 'bad key'); return
    }
    try { key = readFileSync(`/keys/${target.keyFile}`) } catch (err) {
      ws.send(`\x1b[31mKey ${target.keyFile} not found in terminal-keys\x1b[0m\r\n`); ws.close(4404, 'no key'); return
    }
  }

  const hostAlgos = hostKeyAlgorithms(hostKeyName(target.host, target.port))
  if (hostAlgos && !hostAlgos.length) {
    ws.send(`\x1b[31mThe host key on file for ${target.host} is of a type the terminal cannot check — refused\x1b[0m\r\n`)
    ws.close(4403, 'host key type'); return
  }
  ssh.connect({
    host: target.host,
    port: target.port,
    username: user,
    privateKey: key,
    ...(hostAlgos ? { algorithms: { serverHostKey: hostAlgos } } : {}),
    hostVerifier: (key) => hostKeyOk(target.host, target.port, key),
    // Give the network a little time to reconnect in a ProxyJump chain.
    readyTimeout: 15_000,
  })

  ws.on('message', raw => {
    if (!stream) return
    // Try to parse it as a JSON control message; if it is not JSON — raw bytes to the pty.
    if (raw.length < 200) {
      const s = raw.toString('utf-8')
      if (s.startsWith('{') && s.endsWith('}')) {
        try {
          const msg = JSON.parse(s)
          if (msg.type === 'resize' && Number.isInteger(msg.cols) && Number.isInteger(msg.rows)) {
            stream.setWindow(msg.rows, msg.cols, 0, 0)
            return
          }
        } catch {}
      }
    }
    stream.write(raw)
  })

  ws.on('close', () => {
    if (stream) stream.close()
    ssh.end()
    entry.then(e => { if (e?.id) journal({ event: 'end', id: e.id }) })
  })
})

attachConsole(wssConsole, {
  target: async (source, user) => {
    try {
      const r = await fetch(`${APP_URL}/api/sync/terminal?console=${encodeURIComponent(source)}&user=${encodeURIComponent(user)}`, { headers: INTERNAL, signal: AbortSignal.timeout(4000) })
      return r.ok ? await r.json() : null
    } catch { return null }
  },
  hostKeys: { ok: hostKeyOk, algorithms: (host, port) => hostKeyAlgorithms(hostKeyName(host, port)) },
  keyOf: keyReader(privateKey),
  journal,
})

// -----------------------------------------------------------------------------
// /logs — docker logs -f stream through the Docker Engine API (socket).
// URL: /ws/logs?container=cc-app&tail=200
// -----------------------------------------------------------------------------
wssLogs.on('connection', async (ws, req, session) => {
  const url = new URL(req.url, 'http://localhost')
  const container = url.searchParams.get('container') ?? ''
  const tail      = Math.min(parseInt(url.searchParams.get('tail') ?? '200', 10) || 200, 5000)

  // Without Docker the same page reads the journal of a systemd service instead. The target arrives in
  // the same parameter, so the browser does not have to know which kind of install it is talking to.
  if (ALLOWED_UNITS.has(container)) {
    streamJournal(ws, session, container, tail)
    return
  }
  if (!ALLOWED_CONTAINERS.has(container)) {
    ws.send(`\x1b[31mContainer "${container}" not in allow-list\x1b[0m\r\n`)
    ws.close(4404, 'container not allowed')
    return
  }
  if (!docker) {
    ws.send('\x1b[31mDocker socket not available\x1b[0m\r\n')
    ws.close(4500, 'docker unavailable')
    return
  }

  console.log(`[logs] ${session.name ?? '?'} → docker logs -f ${container} (tail=${tail})`)

  let logStream = null
  let closed = false

  try {
    const c = docker.getContainer(container)
    // Docker log stream: multiplexed (stdout+stderr) with an 8-byte header per frame.
    // dockerode `demuxStream` splits it into separate writables — we merge both
    // into one raw stream to the client (the terminal does not care where the colours came from).
    logStream = await c.logs({
      stdout: true, stderr: true, follow: true, timestamps: false,
      tail,
    })
    // The Docker API sends multiplexed frames if TTY=false. For simplicity:
    // demuxStream merges them into one byte stream.
    logStream.on('data', chunk => {
      if (closed || ws.readyState !== ws.OPEN) return
      // Frame header: 8 bytes [STREAM_TYPE(1) 0 0 0 SIZE(4-be)]. Strip header,
      // pass the payload as is. The stream is handled frame by frame.
      let offset = 0
      while (offset < chunk.length) {
        if (chunk.length - offset < 8) break   // partial header — buffer would be needed
        const size = chunk.readUInt32BE(offset + 4)
        const start = offset + 8
        const end = Math.min(start + size, chunk.length)
        ws.send(chunk.subarray(start, end))
        offset = end
      }
    })
    logStream.on('end', () => {
      if (!closed && ws.readyState === ws.OPEN) {
        ws.send('\r\n\x1b[90m[log stream ended]\x1b[0m\r\n')
        ws.close(1000, 'log stream ended')
      }
    })
    logStream.on('error', err => {
      if (!closed && ws.readyState === ws.OPEN) {
        ws.send(`\r\n\x1b[31m[log error: ${err.message}]\x1b[0m\r\n`)
        ws.close(4500, 'log error')
      }
    })
  } catch (err) {
    ws.send(`\x1b[31mFailed to attach: ${err.message}\x1b[0m\r\n`)
    ws.close(4500, 'attach failed')
    return
  }

  ws.on('close', () => {
    closed = true
    if (logStream && logStream.destroy) logStream.destroy()
  })
})

// journalctl -u <unit> -f, for an install without Docker. The unit is already known to be in the
// allow-list; arguments go as a list, never through a shell, so a name cannot become a command.
function streamJournal(ws, session, unit, tail) {
  console.log(`[logs] ${session.name ?? '?'} → journalctl -u ${unit} (tail=${tail})`)
  const child = spawn('journalctl', ['-u', unit, '-n', String(tail), '-f', '--no-pager', '--output', 'short-iso'],
    { stdio: ['ignore', 'pipe', 'pipe'] })

  const send = chunk => { if (ws.readyState === ws.OPEN) ws.send(chunk.toString().replace(/\n/g, '\r\n')) }
  child.stdout.on('data', send)
  child.stderr.on('data', send)
  child.on('error', err => {
    if (ws.readyState !== ws.OPEN) return
    // The usual cause is readable in one line: the service account is not in the systemd-journal group.
    ws.send(`\r\n\x1b[31m[journalctl could not be started: ${err.message}]\x1b[0m\r\n`)
    ws.close(4500, 'journalctl unavailable')
  })
  child.on('close', code => {
    if (ws.readyState !== ws.OPEN) return
    ws.send(`\r\n\x1b[90m[log stream ended${code ? `, exit ${code}` : ''}]\x1b[0m\r\n`)
    ws.close(1000, 'log stream ended')
  })
  ws.on('close', () => { child.kill('SIGTERM') })
}

// In containers this service sits on an internal network, where 0.0.0.0 means "the other containers".
// Without Docker the same line would be the whole network, so the address is a setting and a native
// install binds it to the loopback — nginx is the only thing that ever calls here.
const BIND = process.env.TERMINAL_BIND ?? '0.0.0.0'
httpServer.listen(PORT, BIND, () => {
  console.log(`[boot] cc-terminal WS listening on ${BIND}:${PORT}`)
})
