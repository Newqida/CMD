import type { Config } from 'tailwindcss'

// Colours come from CSS variables (globals.css). This switches
// the light/dark theme through a class on html without recompiling — next-themes
// adds class="dark" or class="light", the variables change.
const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        background:    'rgb(var(--bg) / <alpha-value>)',
        surface:       'rgb(var(--surface) / <alpha-value>)',
        accent:        'rgb(var(--accent) / <alpha-value>)',
        secondary:     'rgb(var(--secondary) / <alpha-value>)',
        'text-primary':'rgb(var(--text-primary) / <alpha-value>)',
        'text-muted':  'rgb(var(--text-muted) / <alpha-value>)',
        border:        'rgb(var(--border) / <alpha-value>)',
        // A universal hover background: white on dark, dark on light. Use it
        // instead of hard-coded bg-white/X in hover styles.
        hover:         'rgb(var(--hover) / <alpha-value>)',
        // the hardware diagram palette (globals.css → --hw-*)
        hw: {
          'chassis-top': 'rgb(var(--hw-chassis-top) / <alpha-value>)',
          'chassis-bottom': 'rgb(var(--hw-chassis-bottom) / <alpha-value>)',
          'chassis-border': 'rgb(var(--hw-chassis-border) / <alpha-value>)',
          'edge': 'rgb(var(--hw-edge) / <alpha-value>)',
          'edge-dim': 'rgb(var(--hw-edge-dim) / <alpha-value>)',
          'edge-mid': 'rgb(var(--hw-edge-mid) / <alpha-value>)',
          'border': 'rgb(var(--hw-border) / <alpha-value>)',
          'ear-bottom': 'rgb(var(--hw-ear-bottom) / <alpha-value>)',
          'panel': 'rgb(var(--hw-panel) / <alpha-value>)',
          'deep': 'rgb(var(--hw-deep) / <alpha-value>)',
          'port': 'rgb(var(--hw-port) / <alpha-value>)',
          'port-up': 'rgb(var(--hw-port-up) / <alpha-value>)',
          'slot': 'rgb(var(--hw-slot) / <alpha-value>)',
          'slot-2': 'rgb(var(--hw-slot-2) / <alpha-value>)',
          'lcd-bg': 'rgb(var(--hw-lcd-bg) / <alpha-value>)',
          'lcd-border': 'rgb(var(--hw-lcd-border) / <alpha-value>)',
          'lcd-text': 'rgb(var(--hw-lcd-text) / <alpha-value>)',
          'lcd-warn-bg': 'rgb(var(--hw-lcd-warn-bg) / <alpha-value>)',
          'lcd-warn-border': 'rgb(var(--hw-lcd-warn-border) / <alpha-value>)',
          'lcd-warn-text': 'rgb(var(--hw-lcd-warn-text) / <alpha-value>)',
          'sas': 'rgb(var(--hw-sas) / <alpha-value>)',
        },
      },
      // body text (Font 4): 13px; titles (Font 2) stay text-sm 14px, muted text (Font 6) text-xs 12px
      fontSize: { body: ['0.8125rem', '1.25rem'] },
      fontFamily: {
        mono: ['var(--font-jetbrains)', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}

export default config
