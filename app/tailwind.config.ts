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
      },
      // body text (Font 4): 13px; titles (Font 2) stay text-sm 14px, muted text (Font 6) text-xs 12px
      fontSize: { body: ['0.8125rem', '1.25rem'] },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}

export default config
