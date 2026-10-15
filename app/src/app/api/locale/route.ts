import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { LOCALES, LOCALE_COOKIE, type AppLocale } from '@/i18n/request'

export const dynamic = 'force-dynamic'

// POST /api/locale — сохраняет выбранную локаль в cookie NEXT_LOCALE.
// Если юзер залогинен, дополнительно апдейтит User.locale в БД чтобы
// следующая сессия с другого браузера начала с той же локали.
// Публичный роут — доступен и в demo-mode (там нет юзера).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const locale = body?.locale
  if (typeof locale !== 'string' || !(LOCALES as readonly string[]).includes(locale)) {
    return NextResponse.json({ error: 'Invalid locale' }, { status: 400 })
  }

  const res = NextResponse.json({ ok: true, locale })
  // 1 год, не HttpOnly (LocaleSwitcher читает из document.cookie для highlight'а).
  res.cookies.set(LOCALE_COOKIE, locale as AppLocale, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    path: '/',
  })

  const session = await getServerSession(authOptions)
  if (session?.user?.id) {
    await prisma.user
      .update({ where: { id: session.user.id }, data: { locale: locale as AppLocale } })
      .catch(() => {}) // не критично для UX — cookie уже поставлен
  }

  return res
}
