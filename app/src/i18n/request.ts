import { getRequestConfig } from 'next-intl/server'
import { cookies } from 'next/headers'

export const LOCALES = ['en', 'ru', 'pl'] as const
export type AppLocale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: AppLocale = 'en'
export const LOCALE_COOKIE = 'NEXT_LOCALE'

function isLocale(v: string | undefined): v is AppLocale {
  return !!v && (LOCALES as readonly string[]).includes(v)
}

// Локаль читается из cookie NEXT_LOCALE (ставится LocaleSwitcher в /settings
// или через server action). Fallback → en. URL остаётся без префикса —
// у нас single-tenant dashboard где локаль = user preference, не route.
export default getRequestConfig(async () => {
  const cookieLocale = cookies().get(LOCALE_COOKIE)?.value
  const locale: AppLocale = isLocale(cookieLocale) ? cookieLocale : DEFAULT_LOCALE

  const messages = (await import(`../../messages/${locale}.json`)).default

  return {
    locale,
    messages,
  }
})
