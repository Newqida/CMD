const createNextIntlPlugin = require('next-intl/plugin')

// Указываем свой путь к request-config (не дефолтный ./i18n/request.ts,
// а внутри src/ где живёт весь app-код).
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    serverComponentsExternalPackages: ['@prisma/client'],
    // src/instrumentation.ts — запуск коллекторов (бывший aggregator) при старте сервера.
    instrumentationHook: true,
  },
}

module.exports = withNextIntl(nextConfig)
