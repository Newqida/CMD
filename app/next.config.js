const createNextIntlPlugin = require('next-intl/plugin')

// Our own path to request-config (not the default ./i18n/request.ts,
// but inside src/ where all app code lives).
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    serverComponentsExternalPackages: ['@prisma/client'],
    // src/instrumentation.ts — starts the collectors when the server starts.
    instrumentationHook: true,
  },
}

module.exports = withNextIntl(nextConfig)
