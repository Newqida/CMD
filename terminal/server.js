// cc-terminal — WebSocket → SSH bridge для web-terminal в CMD.
//
// Auth: NextAuth JWT (from cookie next-auth.session-token or __Secure-...) верифицируется
// через NEXTAUTH_SECRET (тот же что и у cc-app). Если invalid — connection closed 4401.
//
// SSH: приватный ключ читается один раз при старте из /keys/id_ed25519 (mounted volume).
// Public key должен быть добавлен в ~/.ssh/authorized_keys каждого целевого хоста.
//
// WS wire format:
//   Client → Server: raw bytes (stdin для shell). JSON control-messages:
//     {"type":"resize", "cols":N, "rows":N}   — обновление размера pty
//   Server → Client: raw bytes (stdout/stderr shell).
//
// URL: /ws/shell?host=<ip>&user=root  (port default 22)
// Auth token — из cookie автоматически.

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { WebSocketServer } from 'ws'
import { Client as SSHClient } from 'ssh2'
import { parse as parseCookie } from 'cookie'
import { hkdf, createHmac } from 'node:crypto'
import { promisify } from 'node:util'
import Docker from 'dockerode'

const PORT = parseInt(process.env.TERMINAL_PORT ?? '3001', 10)
const NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET
const SSH_KEY_PATH = process.env.SSH_KEY_PATH ?? '/keys/id_ed25519'
const SSH_USER_DEFAULT = process.env.SSH_USER ?? 'root'

// Хосты, к которым разрешено подключаться. Whitelist защищает от подмены
// host параметра клиентом (никаких SSH к arbitrary IP из inet).
// Формат: "name:host[:port]" через запятую. Если пусто — блокируем всё.
// Пример: "gateway:10.0.0.1,proxmox:10.0.0.2:22"
// Список машин: строка ALLOWED_HOSTS из .env + машины, добавленные с сайта. Вторые мост раз в 30 секунд забирает
// у приложения (GET /api/sync/terminal с общим секретом); если приложение не ответило, остаётся прежний список.
const ENV_HOSTS = parseAllowedHosts(process.env.ALLOWED_HOSTS ?? '')
let ALLOWED_HOSTS = new Map(ENV_HOSTS)

// Whitelist контейнеров для /logs stream. Тот же паттерн что и ALLOWED_HOSTS —
// защита от произвольного чтения docker logs. Формат: "name1,name2,..."
// Пустой — feature disabled.
const ALLOWED_CONTAINERS = new Set(
  (process.env.ALLOWED_CONTAINERS ?? '')
    .split(',').map(s => s.trim()).filter(Boolean),
)

// Docker socket для логов. Bind mount /var/run/docker.sock:ro в docker-compose.yml.
const DOCKER_SOCKET = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock'
let docker = null
try {
  docker = new Docker({ socketPath: DOCKER_SOCKET })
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

if (!NEXTAUTH_SECRET) {
  console.error('[fatal] NEXTAUTH_SECRET env is required')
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

// -----------------------------------------------------------------------------
// NextAuth JWT verification.
// NextAuth (v4) шифрует JWT через JWE (не подписывает JWS). Ключ выводится
// из NEXTAUTH_SECRET через HKDF с salt='' и info='NextAuth.js Generated Encryption Key'.
// -----------------------------------------------------------------------------

const hkdfP = promisify(hkdf)

async function getNextAuthKey() {
  const raw = await hkdfP('sha256', NEXTAUTH_SECRET, '', 'NextAuth.js Generated Encryption Key', 32)
  return new Uint8Array(raw)
}
let cachedKey
async function verifySessionCookie(cookieHeader) {
  if (!cookieHeader) return null
  const cookies = parseCookie(cookieHeader)
  const token = cookies['__Secure-next-auth.session-token'] ?? cookies['next-auth.session-token']
  if (!token) return null
  try {
    if (!cachedKey) cachedKey = await getNextAuthKey()
    // NextAuth v4 использует A256GCM
    const { jwtDecrypt } = await import('jose')
    const { payload } = await jwtDecrypt(token, cachedKey, { clockTolerance: 60 })
    return payload
  } catch (err) {
    console.warn('[auth] JWT verify failed:', err.message)
    return null
  }
}

// -----------------------------------------------------------------------------
// HTTP + WebSocket server
// -----------------------------------------------------------------------------

const httpServer = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      ok: true,
      allowed: [...ALLOWED_HOSTS.keys()],
      allowedContainers: [...ALLOWED_CONTAINERS],
    }))
    return
  }
  res.writeHead(404)
  res.end('not found')
})

// Настройка «терминал для всех» хранится в БД cc-app; спрашиваем её по внутренней сети docker.
// Любая ошибка = «нет»: по умолчанию shell только у admin.
const APP_URL = process.env.APP_URL ?? 'http://app:3000'
// общий секрет с приложением: HMAC от NEXTAUTH_SECRET (см. app/src/lib/terminal/hosts.ts)
const INTERNAL = { 'x-cmd-internal': createHmac('sha256', NEXTAUTH_SECRET).update('cc-terminal').digest('hex') }

async function refreshHosts() {
  try {
    const r = await fetch(`${APP_URL}/api/sync/terminal`, { headers: INTERNAL, signal: AbortSignal.timeout(4000) })
    if (!r.ok) return
    const next = new Map()
    for (const h of (await r.json()).hosts ?? []) if (h.alias && h.host) next.set(h.alias, { host: h.host, port: h.port || 22, user: h.user })
    for (const [k, v] of ENV_HOSTS) next.set(k, { ...v, user: next.get(k)?.user })   // .env главнее
    const before = [...ALLOWED_HOSTS.keys()].sort().join(','), after = [...next.keys()].sort().join(',')
    ALLOWED_HOSTS = next
    if (before !== after) console.log(`[hosts] allowed: ${after || '(none — all blocked)'}`)
  } catch { /* приложение недоступно — работаем с прежним списком */ }
}
refreshHosts()
setInterval(refreshHosts, 30_000).unref()

// журнал сессий — в базе приложения; ошибки записи работе терминала не мешают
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

const wss     = new WebSocketServer({ noServer: true })   // /shell
const wssLogs = new WebSocketServer({ noServer: true })   // /logs

httpServer.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname !== '/shell' && url.pathname !== '/logs') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy()
    return
  }
  const session = await verifySessionCookie(req.headers.cookie)
  if (!session) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy()
    return
  }
  // Shell = root по SSH на хосты — только admin (до 2026-10-11 хватало любой сессии, в т.ч. viewer).
  if (url.pathname === '/shell' && session.role !== 'admin' && !(await terminalOpenForAll())) {
    console.warn('[auth] shell denied for role', session.role)
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy()
    return
  }
  if (url.pathname === '/shell') {
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req, session))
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

  // пользователь задан у машины; параметр из адреса годится только для машин из .env без своего пользователя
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

  ssh.connect({
    host: target.host,
    port: target.port,
    username: user,
    privateKey,
    // Даём немного времени на реконнект network в CT-цепочке ProxyJump.
    readyTimeout: 15_000,
  })

  ws.on('message', raw => {
    if (!stream) return
    // Пробуем распарсить как JSON-контрольное сообщение; если не JSON — сырые байты в pty.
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

// -----------------------------------------------------------------------------
// /logs — docker logs -f стрим через Docker Engine API (socket).
// URL: /ws/logs?container=cc-app&tail=200
// -----------------------------------------------------------------------------
wssLogs.on('connection', async (ws, req, session) => {
  const url = new URL(req.url, 'http://localhost')
  const container = url.searchParams.get('container') ?? ''
  const tail      = Math.min(parseInt(url.searchParams.get('tail') ?? '200', 10) || 200, 5000)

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
    // Docker log stream: multiplexed (stdout+stderr) с 8-byte header для каждого frame.
    // dockerode `demuxStream` разбирает и пишет в отдельные writable — мы объединяем оба
    // в один raw stream к клиенту (терминалу всё равно, откуда цвета пришли).
    logStream = await c.logs({
      stdout: true, stderr: true, follow: true, timestamps: false,
      tail,
    })
    // Docker API sends multiplexed frames if TTY=false. Для simplification:
    // используем demuxStream, объединяя в один поток bytes.
    logStream.on('data', chunk => {
      if (closed || ws.readyState !== ws.OPEN) return
      // Frame header: 8 bytes [STREAM_TYPE(1) 0 0 0 SIZE(4-be)]. Strip header,
      // отдаём payload как есть. Обрабатываем поток frame-by-frame.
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

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[boot] cc-terminal WS listening on :${PORT}`)
})
