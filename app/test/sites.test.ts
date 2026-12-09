import { describe, test, expect, vi } from 'vitest'

// siteSlug is pure, but the module it lives in talks to the database, so the client is stood in for.
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { siteSlug } from '@/lib/sites'

describe('the short latin name a site gets for its links', () => {
  test('a plain name becomes itself', () => {
    expect(siteSlug('Warsaw office')).toBe('warsaw-office')
  })

  test('a Russian name is transliterated, not dropped', () => {
    expect(siteSlug('Офис в Варшаве')).toBe('ofis-v-varshave')
    expect(siteSlug('Щёлково')).toBe('schelkovo')
  })

  test('accents and punctuation do not survive into a URL', () => {
    expect(siteSlug('Zürich — Höfe!')).toBe('zurich-hofe')
    expect(siteSlug('  dashes --- everywhere  ')).toBe('dashes-everywhere')
  })

  test('a name that leaves nothing usable still gets a name', () => {
    expect(siteSlug('!!!')).toBe('site')
    expect(siteSlug('')).toBe('site')
  })

  test('a very long name is cut, and never ends on a dash', () => {
    const slug = siteSlug('a'.repeat(200))
    expect(slug.length).toBeLessThanOrEqual(60)
    expect(slug.endsWith('-')).toBe(false)
  })
})
