const createNextIntlPlugin = require('next-intl/plugin')

// Our own path to request-config (not the default ./i18n/request.ts,
// but inside src/ where all app code lives).
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

// Security headers on every answer, so CMD has them behind any proxy. Everything the pages load comes
// from CMD itself (fonts are self-hosted); 'unsafe-inline' stays for the scripts and styles Next inlines.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: CSP },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }]
  },
  serverExternalPackages: ['@prisma/client'],
  // src/instrumentation.ts (starts the collectors when the server starts) is picked up without a flag since Next 15
}

module.exports = withNextIntl(nextConfig)
