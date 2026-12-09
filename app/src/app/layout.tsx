import type { Metadata } from 'next'
import './globals.css'
import './themes.css'
import './fonts'
import Providers from '@/components/Providers'
import AggProvider from '@/components/AggProvider'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'
import { headers } from 'next/headers'

export const metadata: Metadata = {
  title: 'Command Center',
  description: 'Proxmox management dashboard',
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const locale = await getLocale()
  const messages = await getMessages()
  // the script nonce from src/proxy.ts (reading headers also keeps every page dynamic, so each gets its own)
  const nonce = (await headers()).get('x-nonce') ?? undefined

  return (
    // suppressHydrationWarning is needed because next-themes sets the class
    // on <html> before React's first render, which causes a hydration mismatch
    // when the SSR markup differs from the client one.
    // data-preset starts at the default theme on purpose. The real one is a personal setting and arrives
    // after the page loads; until it does, an <html> without the attribute matches no theme rule, so BOTH the
    // side menu and the top menu are visible for a moment on every reload.
    <html lang={locale} data-preset="main" suppressHydrationWarning>
      <body className="bg-background text-text-primary min-h-screen">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers nonce={nonce}>
            {/* AggProvider holds the single SSE subscription to /api/agg/stream (collectors inside cc-app).
                Every useAggEntry(key) in the app reads from aggStore, which is updated
                by this provider. Renders null. */}
            <AggProvider />
            {children}
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
