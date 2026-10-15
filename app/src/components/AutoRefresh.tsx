'use client'

// Страницы, собранные на сервере (списки гостей, счётчики, таблицы), сами не обновляются.
// Раз в 30 секунд просим Next перечитать серверные данные текущей страницы; состояние
// клиентских компонентов (открытые вкладки, фильтры, поля ввода) при этом сохраняется.

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

const REFRESH_MS = 30_000
// здесь пользователь печатает или держит живое соединение — не трогаем
const SKIP = ['/terminal', '/wiki', '/docs', '/scripts']

export default function AutoRefresh() {
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    if (SKIP.some(p => path === p || path.startsWith(`${p}/`))) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [router, path])
  return null
}
