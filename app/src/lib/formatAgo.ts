// "5 minutes ago" in the UI language (Intl.RelativeTimeFormat), short form.
export function formatAgo(sec: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  if (sec < 60) return rtf.format(0, 'second')
  if (sec < 3600) return rtf.format(-Math.floor(sec / 60), 'minute')
  if (sec < 86400) return rtf.format(-Math.floor(sec / 3600), 'hour')
  return rtf.format(-Math.floor(sec / 86400), 'day')
}
