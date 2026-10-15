import type { Config } from 'tailwindcss'

// Цвета берутся из CSS-переменных (globals.css). Это позволяет переключать
// light/dark тему через class на html без перекомпиляции — next-themes
// добавляет class="dark" или class="light", переменные подменяются.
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
        // Универсальный hover-фон: белый на dark, тёмный на light. Используем
        // вместо хардкода bg-white/X в hover-стилях.
        hover:         'rgb(var(--hover) / <alpha-value>)',
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}

export default config
