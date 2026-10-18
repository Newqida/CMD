import type { Metadata } from 'next'
import './globals.css'
import './fonts'
import Providers from '@/components/Providers'
import AggProvider from '@/components/AggProvider'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'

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

  return (
    // suppressHydrationWarning is needed because next-themes sets the class
    // on <html> before React's first render, which causes a hydration mismatch
    // when the SSR markup differs from the client one.
    <html lang={locale} suppressHydrationWarning>
      <body className="bg-background text-text-primary min-h-screen">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>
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
