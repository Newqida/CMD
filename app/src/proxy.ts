import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'

// Without login, from anywhere (the decision never depends on the Host header — the client sets it):
//   login, invite, api/invite, api/auth — sign-in and accepting an invitation
//   api/health   — Docker healthcheck
//   api/config   — read-only public flags (demo mode, terminal access)
//   api/metrics  — Prometheus scrape (text counters by route, no data from the site); nginx admits it
//                  from private networks only, CMD_METRICS_TOKEN adds a Bearer check (api/metrics/route.ts)
//   install      — the agent installer and the files it needs: `curl -fsSL https://<hub>/install | sh`.
//                  No secret in them (the enrolment token is typed by whoever runs the command), and they
//                  are the same files the project publishes with each release.
//   _next/static, _next/image, favicon.ico
// Everything else (hardware, alerts, backups, host snapshots…) needs a session.
const PUBLIC_RE =
  /^\/(?:login|invite|api\/invite|api\/auth|api\/health|api\/config|api\/metrics|install|_next\/static|_next\/image|favicon\.ico)(?:\/|$)/
// Changing requests allowed without login
const PUBLIC_WRITE_RE = /^\/(?:login|invite|api\/invite|api\/auth)(?:\/|$)/
// Machine-to-machine: the handler checks its own secret
//   POST /api/sync/snapshot  — Bearer CMD_SYNC_TOKEN (host script)
//   /api/sync/terminal       — x-cmd-internal HMAC (cc-terminal)
//   GET /api/sync/probes     — Bearer CMD_PROBES_TOKEN (Prometheus http_sd, ICMP checks)
//   POST /api/agent/enrol    — a one-time enrolment token in the body (agent/)
//   GET  /api/agent/authz    — Bearer the agent's own token (nginx auth_request before remote-write)
//   POST /api/agent/snapshot — Bearer the agent's own token (agent/)
//   POST /api/agent/cert     — Bearer the agent's own token AND its current client certificate (agent/)
//   POST /api/agent/events   — Bearer the agent's own token (agent/): what changed on that server, and when
//   POST /api/agent/disks    — Bearer the agent's own token (agent/): health and temperature of its disks
//   POST /api/agent/devices  — Bearer the agent's own token (agent/): the BMCs, switches and UPSes a
//                              collector saw at its site
//   GET  /api/agent/power    — Bearer the agent's own token AND its client certificate: is a power request
//   POST /api/agent/power      waiting for this site, and what came of it (lib/powerTasks.ts)
//   POST /api/agent/platform — Bearer the agent's own token AND its client certificate: its Proxmox token,
//                              made by its installer, for the hub to reach through the tunnel (lib/pveRemote.ts)
//   POST /api/agent/sources  — Bearer the agent's own token AND its client certificate: what a collector read at
//                              its site, and what to read next (lib/sources.ts)
//   POST /api/agent/terminal — Bearer the agent's own token (and its certificate, when it has one): the server
//                              lets the web terminal in (lib/terminal/agentHost.ts)
const MACHINE_POST = new Set([
  '/api/sync/snapshot', '/api/agent/enrol', '/api/agent/snapshot', '/api/agent/cert', '/api/agent/events', '/api/agent/disks',
  '/api/agent/devices', '/api/agent/power', '/api/agent/platform', '/api/agent/terminal', '/api/agent/sources',
])
const MACHINE_GET = new Set(['/api/sync/probes', '/api/agent/authz', '/api/agent/power'])
function machineCall(req: NextRequest, path: string): boolean {
  return (req.method === 'POST' && MACHINE_POST.has(path)) || path === '/api/sync/terminal'
    || (req.method === 'GET' && MACHINE_GET.has(path))
}

// In demo mode these sections are not served without login, not even read-only.
const DEMO_DENY_RE = /^\/(?:api\/(?:docs|firewall|scripts|users|invites|host|ansible|backup|settings|notifications|cloudflare|terminal)|docs|terminal|scripts|settings)(?:\/|$)/

// demo-mode cache. Every worker keeps its own in-memory cache. A short TTL so
// a toggle change in another worker/tab is picked up within seconds.
let cachedDemo: { enabled: boolean; expiresAt: number } | null = null
const DEMO_TTL_MS = 5_000

// Asked from the app itself, never from the request origin (Host is client-controlled).
const SELF_URL = `http://127.0.0.1:${process.env.PORT || 3000}`

async function isDemoModeCached(): Promise<boolean> {
  const now = Date.now()
  if (cachedDemo && cachedDemo.expiresAt > now) return cachedDemo.enabled
  try {
    // AbortController works in the Edge Runtime; so does AbortSignal.timeout,
    // but a manual controller keeps an old Node runtime from crashing.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const res = await fetch(`${SELF_URL}/api/config/demo-mode`, { signal: controller.signal })
    clearTimeout(timer)
    const json = await res.json() as { enabled?: boolean }
    const enabled = json.enabled === true
    cachedDemo = { enabled, expiresAt: now + DEMO_TTL_MS }
    return enabled
  } catch {
    // Fail-secure: if the endpoint is unavailable, demo counts as NOT enabled.
    cachedDemo = { enabled: false, expiresAt: now + DEMO_TTL_MS }
    return false
  }
}

// Changing requests come only from CMD's own pages. The session cookie is SameSite=Lax, which still lets
// a page on any sibling subdomain of the same site send it; so a browser request from another origin is
// refused here. Sec-Fetch-Site is set by current browsers; older ones are compared by the Origin host.
// Requests with neither header (scripts, curl) still need the cookie or their own secret.
function crossOrigin(req: NextRequest): boolean {
  const site = req.headers.get('sec-fetch-site')
  if (site) return site !== 'same-origin' && site !== 'none'
  const origin = req.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).hostname !== (req.headers.get('host') ?? '').replace(/:\d+$/, '')
  } catch {
    return true
  }
}

// Content-Security-Policy with a fresh nonce per request: Next puts the nonce on its own scripts (it reads the
// policy from the request headers), the root layout passes it to next-themes' inline script. No 'unsafe-inline'
// for scripts. Styles keep 'unsafe-inline': the pages use style="" attributes, which a nonce cannot cover.
function csp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ')
}

function next(req: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID())
  const policy = csp(nonce)
  const headers = new Headers(req.headers)
  headers.set('x-nonce', nonce)
  headers.set('Content-Security-Policy', policy)
  const res = NextResponse.next({ request: { headers } })
  res.headers.set('Content-Security-Policy', policy)
  return res
}

export default async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname

  // 0. A changing request from another site is refused before anything else (machine calls carry no Origin)
  const readOnly = req.method === 'GET' || req.method === 'HEAD'
  if (!readOnly && !machineCall(req, path) && crossOrigin(req)) {
    return NextResponse.json({ error: 'cross-origin request refused' }, { status: 403 })
  }

  // 1. Public paths pass right away; changing requests only where it makes sense
  if ((PUBLIC_RE.test(path) && (readOnly || PUBLIC_WRITE_RE.test(path))) || machineCall(req, path)) {
    return next(req)
  }

  // 2. demoMode: without login — viewing only. Every changing request (POST/PUT/PATCH/DELETE) and sensitive
  //    APIs (doc files, firewall, scripts, users, host power, terminal) require login as usual.
  if (readOnly && !DEMO_DENY_RE.test(path) && await isDemoModeCached()) {
    return next(req)
  }

  // 3. Otherwise — check the NextAuth JWT directly with getToken (without the withAuth wrapper,
  // to avoid non-obvious behaviour with nested proxies).
  const token = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  })
  // revoked: the account was deleted or its password changed after this cookie was issued (lib/auth.ts)
  if (!token || token.revoked) {
    // API callers (fetch, EventSource) get a plain 401, not the HTML of the login page
    if (path.startsWith('/api/')) return NextResponse.json({ error: 'sign-in required' }, { status: 401 })
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('callbackUrl', path)
    return NextResponse.redirect(url)
  }
  return next(req)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
