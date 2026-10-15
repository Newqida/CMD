'use client'

import { SessionProvider } from 'next-auth/react'
import { ThemeProvider } from 'next-themes'
import PaletteProvider from './PaletteProvider'
import PresetProvider from './PresetProvider'
import PageAccentSync from './PageAccentSync'

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        themes={['dark', 'light']}
        disableTransitionOnChange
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
