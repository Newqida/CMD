import type { Metadata } from 'next'
import './globals.css'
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
    // suppressHydrationWarning нужен потому что next-themes выставляет class
    // на <html> до первого рендера React, что вызывает hydration mismatch
    // если SSR-разметка отличается от клиентской.
    <html lang={locale} suppressHydrationWarning>
      <body className="bg-background text-text-primary min-h-screen">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>
            {/* AggProvider держит единственную SSE-подписку к /api/agg/stream (коллекторы внутри cc-app).
                Все useAggEntry(key) в приложении читают из aggStore, обновляемого
                этим провайдером. Renders null. */}
            <AggProvider />
            {children}
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
