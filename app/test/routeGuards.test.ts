// Every route that changes something must check who is asking. This scans the route files, so a new
// route without a guard (or with the old display-name admin check) fails the test before it ships.
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const API = path.resolve(__dirname, '../src/app/api')

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? routeFiles(p) : e.name === 'route.ts' ? [p] : []
  })
}

const rel = (p: string) => path.relative(API, path.dirname(p))
const files = routeFiles(API).map((p) => ({ route: rel(p), src: fs.readFileSync(p, 'utf8') }))
const MUTATING = /export (?:async function|const) (POST|PUT|PATCH|DELETE)\b/

// Routes that change state on purpose without a role: the guard is something else.
const OWN_GUARD: Record<string, string> = {
  'invite/[token]': 'accepting an invitation: the one-time token is the credential',
  'locale': 'any visitor may switch the UI language (stored on the user only when signed in)',
  'agent/enrol': 'a server joining: the one-time enrolment token in the body is the credential',
}

describe('API route guards', () => {
  it('finds the route files', () => {
    expect(files.length).toBeGreaterThan(40)
  })

  for (const f of files.filter((x) => MUTATING.test(x.src))) {
    it(`${f.route}: changing requests check the caller`, () => {
      if (OWN_GUARD[f.route]) return
      const guarded =
        f.src.includes('requireRole(') ||
        f.src.includes('isInternal(') ||               // cc-terminal: x-cmd-internal HMAC
        f.src.includes('requireBearer(') ||            // host snapshot: CMD_SYNC_TOKEN
        f.src.includes('agentByToken(') ||             // agent: the server's own token, checked in the database
        f.src.includes('authenticateAgent(') ||        // agent: its token and, when it has one, its client certificate
        (f.src.includes('getServerSession(') && /role (?:!==|===) 'admin'/.test(f.src))
      expect(guarded, 'no requireRole / role check / own secret in a route that changes state').toBe(true)
    })
  }

  // The proxy only decrypts the cookie; a deleted or demoted account is noticed by getServerSession
  // (lib/auth.ts session callback). So every read route must call it too, unless it is public on purpose.
  const PUBLIC_READ: Record<string, string> = {
    'health': 'liveness probe, returns ok only',
    'metrics': 'Prometheus scrape (proxy allowlist)',
    'auth/[...nextauth]': 'NextAuth itself',
    'config/demo-mode': 'public boolean for the proxy and banner',
    'config/terminal-access': 'public boolean',
    'invite/[token]': 'one-time token is the credential',
    'sync/snapshot': 'host timer, CMD_SYNC_TOKEN',
    'sync/terminal': 'cc-terminal, internal HMAC',
    'sync/probes': 'Prometheus http_sd, CMD_PROBES_TOKEN (and 404 until it is set)',
  }
  for (const f of files.filter((x) => /export (?:async function|const) GET\b/.test(x.src))) {
    it(`${f.route}: reads check the session against the database`, () => {
      if (PUBLIC_READ[f.route]) return
      const checked = /requireRole\(|requireReader\(|getServerSession\(|isInternal\(|requireBearer\(|agentByToken\(|authenticateAgent\(/.test(f.src)
      expect(checked, 'GET without requireReader / requireRole').toBe(true)
    })
  }

  it('no route decides admin by the display name', () => {
    const bad = files.filter((f) => /ADMIN_USERNAME|user\??\.name\s*[!=]==/.test(f.src)).map((f) => f.route)
    expect(bad).toEqual([])
  })
})
