// /console — the command line of a switch, over SSH or telnet.
// URL: /ws/console?source=<id>&proto=ssh|telnet
//
// Which switch, and whether this person may, is the app's word (GET /api/sync/terminal?console=…): only the address of a
// switch a collector already reads, only for an admin who runs that site. The login is typed into the terminal and lives
// in this connection alone: it is not stored, not logged and not sent anywhere but to the switch.
//
// A switch of another site is reached through that site's collector, when its agent is in the terminal: a private address
// there may be another machine here.

import { connect } from 'node:net'
import { readFileSync } from 'node:fs'
import { Client as SSHClient } from 'ssh2'
import { Telnet } from './telnet.js'

const CONNECT_MS = 10_000
const LINE_MAX = 128
// Switches live for twenty years, and speak what was new then. Offered last: a newer one never comes to them.
const OLD_ALGORITHMS = {
  kex: { append: ['diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha1', 'diffie-hellman-group1-sha1'] },
  cipher: { append: ['aes256-cbc', 'aes192-cbc', 'aes128-cbc', '3des-cbc'] },
  hmac: { append: ['hmac-sha1', 'hmac-md5'] },
  serverHostKey: { append: ['ssh-rsa'] },
}

/** deps: target(source, user), hostKeys { name, ok, algorithms }, keyOf(file), journal(body) */
export function attachConsole(wss, deps) {
  wss.on('connection', async (ws, req, session) => {
    const url = new URL(req.url, 'http://localhost')
    const proto = url.searchParams.get('proto') === 'telnet' ? 'telnet' : 'ssh'
    const say = text => { if (ws.readyState === ws.OPEN) ws.send(text) }
    const fail = (text, reason) => { say(`\r\n\x1b[31m${text}\x1b[0m\r\n`); ws.close(4500, reason) }

    // what is typed goes to whoever reads now: the question about the login, then the switch
    // (a line typed while an old switch still counts its keys is kept for it)
    const early = []
    const keep = raw => { if (early.length < 64) early.push(raw) }
    const listen = to => { typed = to; for (const raw of early.splice(0)) to(raw) }
    let typed = keep, resized = () => {}, size = { cols: 80, rows: 24 }
    const ends = []
    ws.on('message', raw => {
      if (raw.length < 200) {
        const s = raw.toString('utf-8')
        if (s.startsWith('{') && s.endsWith('}')) {
          try {
            const m = JSON.parse(s)
            if (m.type === 'resize' && Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols > 0 && m.cols < 1000 && m.rows > 0 && m.rows < 1000) { size = m; resized(m); return }
          } catch { /* a brace somebody typed */ }
        }
      }
      typed(raw)
    })
    ws.on('close', () => { for (const end of ends.reverse()) try { end() } catch { /* closed already */ } })

    const target = await deps.target(url.searchParams.get('source') ?? '', session.id ?? '')
    if (!target?.host) { fail(target?.error ?? 'This switch is not available', 'not allowed'); return }
    if (ws.readyState !== ws.OPEN) return
    const port = proto === 'ssh' ? 22 : 23
    console.log(`[console] ${session.name ?? '?'} → ${proto} ${target.name} (${target.host}:${port})${target.via ? ` via ${target.via.host}` : ''}`)
    const entry = deps.journal({ event: 'start', username: session.name ?? '?', alias: target.name, target: `${proto} ${target.host}:${port}` })
    ends.push(() => { entry.then(e => { if (e?.id) deps.journal({ event: 'end', id: e.id }) }) })

    try {
      const login = proto === 'ssh' ? { user: await ask('login: ', true), password: await ask('password: ', false) } : null
      if (login && !login.user) { fail('A login is needed', 'no login'); return }
      say('\x1b[90m…\x1b[0m\r\n')
      const sock = target.via ? await through(target.via, target.host, port) : await direct(target.host, port)
      ends.push(() => sock.destroy())
      if (login) openSsh(sock, login); else openTelnet(sock)
    } catch (err) {
      fail(err.message, 'no connection')
    }

    /** one line typed into the terminal; a password is not shown */
    function ask(prompt, shown) {
      say(prompt)
      return new Promise((resolve, reject) => {
        let line = ''
        ends.push(() => reject(new Error('closed')))
        listen(raw => {
          for (const c of raw.toString('utf-8')) {
            if (c === '\r' || c === '\n') { typed = keep; say('\r\n'); resolve(shown ? line.trim() : line); return }
            if (c === '\u0003') { ws.close(1000, 'cancelled'); return }
            if (c === '\u007f' || c === '\b') { if (line) { line = line.slice(0, -1); if (shown) say('\b \b') } }
            else if (c >= ' ' && line.length < LINE_MAX) { line += c; if (shown) say(c) }
          }
        })
      })
    }

    function openTelnet(sock) {
      const t = new Telnet(b => sock.write(b), b => say(b))
      t.resize(size.cols, size.rows)
      sock.on('data', b => t.feed(b))
      sock.on('error', err => fail(`Telnet: ${err.message}`, 'telnet error'))
      sock.on('close', () => ws.close(1000, 'the switch closed the connection'))
      listen(raw => t.type(raw))
      resized = m => t.resize(m.cols, m.rows)
    }

    function openSsh(sock, login) {
      const ssh = new SSHClient()
      ends.push(() => ssh.end())
      ssh.on('ready', () => ssh.shell({ term: 'xterm', cols: size.cols, rows: size.rows }, (err, stream) => {
        if (err) { fail(`The switch gave no command line: ${err.message}`, 'no shell'); return }
        stream.on('data', b => say(b))
        stream.stderr.on('data', b => say(b))
        stream.on('close', () => ws.close(1000, 'the switch closed the connection'))
        listen(raw => stream.write(raw))
        resized = m => stream.setWindow(m.rows, m.cols, 0, 0)
      }))
      ssh.on('keyboard-interactive', (_n, _i, _l, prompts, done) => done(prompts.map(() => login.password)))
      ssh.on('error', err => fail(err.level === 'client-authentication' ? 'The switch did not accept this login' : `SSH: ${err.message}`, 'ssh error'))
      const known = deps.hostKeys.algorithms(target.host, port)
      if (known && !known.length) { fail('The host key on file for this switch is of a type the terminal cannot check', 'host key type'); return }
      ssh.connect({
        sock, username: login.user, password: login.password, tryKeyboard: true, readyTimeout: 20_000,
        algorithms: { ...OLD_ALGORITHMS, ...(known ? { serverHostKey: known } : {}) },
        hostVerifier: key => deps.hostKeys.ok(target.host, port, key),
      })
    }

    function direct(host, p) {
      return new Promise((resolve, reject) => {
        const sock = connect({ host, port: p })
        ends.push(() => sock.destroy())
        sock.setTimeout(CONNECT_MS, () => { sock.destroy(); reject(new Error(`${host}:${p} does not answer`)) })
        sock.once('connect', () => { sock.setTimeout(0); sock.setKeepAlive(true, 30_000); sock.removeAllListeners('error'); sock.on('error', () => {}); resolve(sock) })
        sock.once('error', err => reject(new Error(err.code === 'ECONNREFUSED' ? `${host}:${p} is closed: ${proto} is turned off on the switch` : `${host}:${p}: ${err.message}`)))
      })
    }

    /** a way to the switch through the collector of its site */
    function through(via, host, p) {
      return new Promise((resolve, reject) => {
        const jump = new SSHClient()
        ends.push(() => jump.end())
        jump.on('ready', () => jump.forwardOut('127.0.0.1', 0, host, p, (err, stream) => {
          if (err) reject(new Error(`The collector cannot reach ${host}:${p}: ${err.message}`)); else resolve(stream)
        }))
        jump.on('error', err => reject(new Error(`The collector ${via.host} does not let the terminal in: ${err.message}`)))
        const known = deps.hostKeys.algorithms(via.host, via.port)
        jump.connect({
          host: via.host, port: via.port, username: via.user, privateKey: deps.keyOf(via.keyFile), readyTimeout: 15_000,
          ...(known ? { algorithms: { serverHostKey: known } } : {}), hostVerifier: key => deps.hostKeys.ok(via.host, via.port, key),
        })
      })
    }
  })
}

/** a private key of terminal-keys/, by name: no paths */
export function keyReader(shared) {
  return file => {
    if (!file) return shared
    if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(file) || file.endsWith('.pub')) throw new Error('Invalid key file name')
    return readFileSync(`/keys/${file}`)
  }
}
