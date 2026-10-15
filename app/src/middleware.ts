import { NextRequest, NextResponse } from 'next/server'
import { getToken } from 'next-auth/jwt'

// Публичные пути (без auth):
//   login              — страница входа
//   api/auth           — NextAuth endpoints
//   api/health         — Docker healthcheck
//   api/hardware       — read-only IPMI+hwmon sensors, dashboard fetch
//   api/prometheus     — все Prometheus агрегаты, dashboard fetch
//   api/alerts         — read-only Alertmanager/Prometheus rules
//   api/backups        — read-only backup metadata list (не даёт скачать файл)
//   api/config         — read-only public configuration (в т.ч. demo-mode флаг)
//   api/deploy         — read-only deploy metadata (SHA/branch/message)
//   api/sync           — POST требует Bearer в самом хендлере; GET open (read-only inventory)
//   api/metrics        — Prometheus scrape endpoint (текст, не JSON)
//   _next/static, _next/image, favicon.ico
const PUBLIC_PATH_RE =
  /^\/(?:login|invite|api\/invite|api\/auth|api\/health|api\/hardware|api\/prometheus|api\/alerts|api\/backups|api\/config|api\/deploy|api\/sync|api\/metrics|_next\/static|_next\/image|favicon\.ico)/

const INTERNAL_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|app(?::|$)|nextjs(?::|$)|cc-app(?::|$))/
const EXTERNAL_PUBLIC_RE = /^\/(?:login|invite|api\/invite|api\/auth|api\/health|api\/config|_next\/static|_next\/image|favicon\.ico)/
const PUBLIC_WRITE_RE = /^\/(?:login|invite|api\/invite|api\/auth|api\/sync)(?:\/|$)/

// В демо-режиме эти разделы без входа не отдаём даже на чтение.
const DEMO_DENY_RE = /^\/(?:api\/(?:docs|firewall|scripts|users|invites|host|ansible|backup|settings|notifications|cloudflare|terminal)|docs|terminal|scripts|settings)(?:\/|$)/

// Кеш demo-mode. Каждый worker держит свой in-memory кеш. TTL небольшой чтобы
// изменение toggle-а на другом воркере/вкладке подхватилось за считанные секунды.
let cachedDemo: { enabled: boolean; expiresAt: number } | null = null
const DEMO_TTL_MS = 5_000

async function isDemoModeCached(origin: string): Promise<boolean> {
  const now = Date.now()
  if (cachedDemo && cachedDemo.expiresAt > now) return cachedDemo.enabled
  try {
    // AbortController совместим с Edge Runtime; AbortSignal.timeout — тоже,
    // но подстрахуемся ручным controller чтобы старый Node runtime не крашился.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const res = await fetch(`${origin}/api/config/demo-mode`, { signal: controller.signal })
    clearTimeout(timer)
    const json = await res.json() as { enabled?: boolean }
    const enabled = json.enabled === true
    cachedDemo = { enabled, expiresAt: now + DEMO_TTL_MS }
    return enabled
  } catch {
    // Fail-secure: если endpoint недоступен, считаем что demo НЕ включён.
    cachedDemo = { enabled: false, expiresAt: now + DEMO_TTL_MS }
    return false
  }
}

export default async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname

  // 1. Публичные пути пропускаем сразу
  //    Открытые пути открыты только на чтение; изменяющие запросы без входа разрешены лишь там,
  //    где это нужно по смыслу (вход, приглашение, приём снимка с Bearer-токеном).
  //    Через публичный домен (запрос пришёл с nginx шлюза) без входа доступен только минимум: вход, приглашение,
  //    health, флаг demo и приём снимка. Метрики, датчики, алерты, бэкапы и инвентарь без входа отдаём
  //    только внутренним клиентам, которые ходят напрямую по IP (Prometheus, healthcheck).
  const readOnly = req.method === 'GET' || req.method === 'HEAD'
  const host = (req.headers.get('host') ?? '').toLowerCase()
  const internal = INTERNAL_HOST_RE.test(host)
  const publicOk = internal
    ? PUBLIC_PATH_RE.test(path) && (readOnly || PUBLIC_WRITE_RE.test(path))
    : (EXTERNAL_PUBLIC_RE.test(path) && (readOnly || PUBLIC_WRITE_RE.test(path)))
      || (req.method === 'POST' && path === '/api/sync/snapshot') // снимок с хоста: Bearer-токен проверяет сам обработчик
  if (publicOk) {
    return NextResponse.next()
  }

  // 2. demoMode: без входа — только просмотр. Любой изменяющий запрос (POST/PUT/PATCH/DELETE) и чувствительные
  //    API (файлы доков, файрвол, скрипты, пользователи, питание хоста, терминал) требуют входа как обычно.
  if (readOnly && !DEMO_DENY_RE.test(path) && await isDemoModeCached(req.nextUrl.origin)) {
    return NextResponse.next()
  }

  // 3. Иначе — проверяем NextAuth JWT напрямую через getToken (без обёртки withAuth,
  // чтобы избежать non-obvious behaviour при вложенных middleware).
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
