import { getRequestConfig } from 'next-intl/server'
import { cookies } from 'next/headers'

export const LOCALES = ['en', 'ru', 'pl'] as const
export type AppLocale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: AppLocale = 'en'
export const LOCALE_COOKIE = 'NEXT_LOCALE'

function isLocale(v: string | undefined): v is AppLocale {
  return !!v && (LOCALES as readonly string[]).includes(v)
}

// The locale is read from the NEXT_LOCALE cookie (set by LocaleSwitcher in /settings
// or by a server action). Fallback → en. The URL has no prefix —
// this is a single-tenant dashboard where the locale is a user preference, not a route.
export default getRequestConfig(async () => {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value
  const locale: AppLocale = isLocale(cookieLocale) ? cookieLocale : DEFAULT_LOCALE

  const messages = (await import(`../../messages/${locale}.json`)).default

  return {
    locale,
    messages,
  }
})
