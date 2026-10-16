// Chart series colours come from theme variables (--chart-1 … --chart-12 in globals.css),
// so they change with the palette and preset. Components take series colours only from here.
export const CHART_COLORS: string[] = Array.from({ length: 12 }, (_, i) => `var(--chart-${i + 1})`)
export const chartColor = (i: number) => CHART_COLORS[i % CHART_COLORS.length]
/** Maximally different hues (--distinct-1 … 12): for many similar series, e.g. one line per disk. Not tied to the palette. */
export const DISTINCT_COLORS: string[] = Array.from({ length: 12 }, (_, i) => `var(--distinct-${i + 1})`)
export const CHART_GRID = 'rgb(var(--border))'
export const CHART_TEXT = 'rgb(var(--text-muted))'
export const CHART_SURFACE = 'rgb(var(--surface))'

/** A theme colour as a ready rgb(…) string — for libraries that do not understand var() (xterm draws on canvas). Browser only. */
export function resolveColor(css: string): string {
  const el = document.createElement('span')
  el.style.color = css
  document.body.appendChild(el)
  const out = getComputedStyle(el).color
  el.remove()
  return out
}

/** Terminal palette (web terminal, logs) from the current theme and palette. */
export function xtermTheme() {
  const r = resolveColor
  return {
    background: r('rgb(var(--bg))'), foreground: r('rgb(var(--text-primary))'), cursor: r('rgb(var(--accent))'),
    black: r('rgb(var(--bg))'), red: r('rgb(var(--c-bad))'), green: r('rgb(var(--c-ok))'), yellow: r('rgb(var(--c-warn))'),
    blue: r('var(--chart-2)'), magenta: r('var(--chart-4)'), cyan: r('var(--chart-6)'),
    white: r('rgb(var(--text-primary))'), brightBlack: r('rgb(var(--text-muted))'),
  }
}
