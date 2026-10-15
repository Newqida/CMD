import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { loadInventory, MODULES } from '@/lib/inventory'
import { TEMPLATES } from '@/lib/devices'
import { SECTIONS, isSection, validateSection } from '@/lib/site/schema'
import { loadSiteOverrides, overriddenSections, resetSection, saveSection } from '@/lib/site/store'

// Редактор площадки (только admin):
//   GET    — действующие значения разделов, какие из них изменены с сайта, список шаблонов и модулей
//   PUT    — { section, value }: проверить и сохранить раздел
//   DELETE — ?section=…: вернуть раздел к значению из site.json
export const dynamic = 'force-dynamic'

const ctx = () => ({ modules: MODULES, templates: Object.keys(TEMPLATES) })

async function snapshot() {
  await loadSiteOverrides()
  const inv = loadInventory() as unknown as Record<string, unknown>
  return {
    sections: Object.fromEntries(SECTIONS.map((s) => [s, inv[s]])),
    overridden: overriddenSections(),
    modules: MODULES,
    templates: Object.values(TEMPLATES).map((t) => ({ id: t.id, kind: t.kind, name: `${t.vendor} ${t.model}` })),
    guests: loadInventory().nodes.map((n) => ({ vmid: n.vmid, name: n.name })),
  }
}

export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error
  return NextResponse.json(await snapshot())
}

export async function PUT(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const body = await req.json().catch(() => ({})) as { section?: unknown; value?: unknown }
  if (!isSection(body.section)) return NextResponse.json({ error: 'unknown section' }, { status: 400 })
  const res = validateSection(body.section, body.value, ctx())
  if ('error' in res) return NextResponse.json({ error: res.error }, { status: 400 })
  await saveSection(body.section, res.value, session.user?.name ?? '?')
  return NextResponse.json(await snapshot())
}

export async function DELETE(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const section = req.nextUrl.searchParams.get('section')
  if (!isSection(section)) return NextResponse.json({ error: 'unknown section' }, { status: 400 })
  await resetSection(section, session.user?.name ?? '?')
  return NextResponse.json(await snapshot())
}
