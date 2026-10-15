import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { LOCALES, LOCALE_COOKIE, type AppLocale } from '@/i18n/request'

export const dynamic = 'force-dynamic'

// POST /api/locale — stores the chosen locale in the NEXT_LOCALE cookie.
// If the user is logged in, User.locale is also updated in the database so
// the next session from another browser starts with the same locale.
// Public route — also available in demo mode (there is no user there).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const locale = body?.locale
  if (typeof locale !== 'string' || !(LOCALES as readonly string[]).includes(locale)) {
    return NextResponse.json({ error: 'Invalid locale' }, { status: 400 })
  }

  const res = NextResponse.json({ ok: true, locale })
  // 1 year, not HttpOnly (LocaleSwitcher reads it from document.cookie for highlighting).
  res.cookies.set(LOCALE_COOKIE, locale as AppLocale, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    path: '/',
  })

  const session = await getServerSession(authOptions)
  if (session?.user?.id) {
    await prisma.user
      .update({ where: { id: session.user.id }, data: { locale: locale as AppLocale } })
      .catch(() => {}) // not critical — the cookie is already set
  }

  return res
}
