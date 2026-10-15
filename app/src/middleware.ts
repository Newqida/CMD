import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'

// Public paths (no auth):
//   login              — the login page
//   api/auth           — NextAuth endpoints
//   api/health         — Docker healthcheck
//   api/hardware       — read-only IPMI+hwmon sensors, dashboard fetch
//   api/prometheus     — all Prometheus aggregates, dashboard fetch
//   api/alerts         — read-only Alertmanager/Prometheus rules
//   api/backups        — read-only backup metadata list (cannot download a file)
//   api/config         — read-only public configuration (incl. the demo-mode flag)
//   api/deploy         — read-only deploy metadata (SHA/branch/message)
//   api/sync           — POST requires a Bearer token in the handler itself; GET is open (read-only inventory)
//   api/metrics        — Prometheus scrape endpoint (text, not JSON)
//   _next/static, _next/image, favicon.ico
const PUBLIC_PATH_RE =
  /^\/(?:login|invite|api\/invite|api\/auth|api\/health|api\/hardware|api\/prometheus|api\/alerts|api\/backups|api\/config|api\/deploy|api\/sync|api\/metrics|_next\/static|_next\/image|favicon\.ico)/

const INTERNAL_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|app(?::|$)|nextjs(?::|$)|cc-app(?::|$))/
const EXTERNAL_PUBLIC_RE = /^\/(?:login|invite|api\/invite|api\/auth|api\/health|api\/config|_next\/static|_next\/image|favicon\.ico)/
const PUBLIC_WRITE_RE = /^\/(?:login|invite|api\/invite|api\/auth|api\/sync)(?:\/|$)/

// In demo mode these sections are not served without login, not even read-only.
const DEMO_DENY_RE = /^\/(?:api\/(?:docs|firewall|scripts|users|invites|host|ansible|backup|settings|notifications|cloudflare|terminal)|docs|terminal|scripts|settings)(?:\/|$)/

// demo-mode cache. Every worker keeps its own in-memory cache. A short TTL so
// a toggle change in another worker/tab is picked up within seconds.
let cachedDemo: { enabled: boolean; expiresAt: number } | null = null
const DEMO_TTL_MS = 5_000

async function isDemoModeCached(origin: string): Promise<boolean> {
  const now = Date.now()
  if (cachedDemo && cachedDemo.expiresAt > now) return cachedDemo.enabled
  try {
    // AbortController works in the Edge Runtime; so does AbortSignal.timeout,
    // but a manual controller keeps an old Node runtime from crashing.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const res = await fetch(`${origin}/api/config/demo-mode`, { signal: controller.signal })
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

export default async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname

  // 1. Public paths pass right away
  //    Open paths are read-only; changing requests without login are allowed only where
  //    it makes sense (login, invitation, snapshot upload with a Bearer token).
  //    Through the public domain (the request came via the gateway nginx) only the minimum is open without login: login, invitation,
  //    health, the demo flag and the snapshot upload. Metrics, sensors, alerts, backups and inventory are served without login
  //    only to internal clients that connect by IP directly (Prometheus, healthcheck).
  const readOnly = req.method === 'GET' || req.method === 'HEAD'
  const host = (req.headers.get('host') ?? '').toLowerCase()
  const internal = INTERNAL_HOST_RE.test(host)
  const publicOk = internal
    ? PUBLIC_PATH_RE.test(path) && (readOnly || PUBLIC_WRITE_RE.test(path))
    : (EXTERNAL_PUBLIC_RE.test(path) && (readOnly || PUBLIC_WRITE_RE.test(path)))
      || (req.method === 'POST' && path === '/api/sync/snapshot') // host snapshot: the handler checks the Bearer token itself
  if (publicOk) {
    return NextResponse.next()
  }

  // 2. demoMode: without login — viewing only. Every changing request (POST/PUT/PATCH/DELETE) and sensitive
  //    APIs (doc files, firewall, scripts, users, host power, terminal) require login as usual.
  if (readOnly && !DEMO_DENY_RE.test(path) && await isDemoModeCached(req.nextUrl.origin)) {
    return NextResponse.next()
  }

  // 3. Otherwise — check the NextAuth JWT directly with getToken (without the withAuth wrapper,
  // to avoid non-obvious behaviour with nested middleware).
  const token = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  })
  if (!token) {
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('callbackUrl', path)
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
