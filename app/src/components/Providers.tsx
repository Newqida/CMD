'use client'

import { SessionProvider } from 'next-auth/react'
import { ThemeProvider } from 'next-themes'
import PaletteProvider from './PaletteProvider'
import PresetProvider from './PresetProvider'
import PageAccentSync from './PageAccentSync'

export default function Providers({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  return (
    <SessionProvider>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        themes={['dark', 'light']}
        disableTransitionOnChange
        nonce={nonce}
      >
        <PaletteProvider>
          <PresetProvider>
            <PageAccentSync />
            {children}
          </PresetProvider>
        </PaletteProvider>
      </ThemeProvider>
    </SessionProvider>
  )
}
