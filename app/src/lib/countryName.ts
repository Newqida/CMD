// A country name in the UI language from its ISO 3166 code (Cloudflare reports codes like "DE").
const cache = new Map<string, Intl.DisplayNames>()

export function countryName(code: string, locale: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code
  try {
    let dn = cache.get(locale)
    if (!dn) { dn = new Intl.DisplayNames([locale], { type: 'region' }); cache.set(locale, dn) }
    return dn.of(code) ?? code
  } catch {
    return code
  }
}
