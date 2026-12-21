import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { loadInventory, MODULES } from '@/lib/inventory'
import { TEMPLATES } from '@/lib/devices'
import { query } from '@/lib/collect/prom'
import { prometheusConfigured } from '@/lib/inventory'
import { SECTIONS, isSection, validateSection } from '@/lib/site/schema'
import { loadSiteOverrides, overriddenSections, resetSection, saveSection } from '@/lib/site/store'

// Site editor (admin only):
//   GET    — effective section values, which were changed in the UI, the template and module lists
//   PUT    — { section, value }: validate and save a section
//   DELETE — ?section=…: restore a section to its site.json value
export const dynamic = 'force-dynamic'

const ctx = () => ({ modules: MODULES, templates: Object.keys(TEMPLATES) })

/** label values each `group by` finds in the store, so the rack form can offer them instead of asking */
async function values(expr: string, label: string): Promise<string[]> {
  try {
    return Array.from(new Set((await query(expr)).map((r) => r.metric[label]).filter((x): x is string => !!x))).sort()
  } catch { return [] }
}

/** What the metric labels of the rack can be, as the store has them: offered in the form, never required */
async function metricLabels() {
  if (!prometheusConfigured()) return {}
  const [instance, ipmiJob, ipmiInstance, enclosure, sw] = await Promise.all([
    values('group by (instance) (node_uname_info)', 'instance'),
    values('group by (job) (ipmi_up)', 'job'),
    values('group by (instance) (ipmi_up)', 'instance'),
    values('group by (enclosure) (cmd_hw_enclosure_bay)', 'enclosure'),
    values('group by (switch) (cmd_switch_up)', 'switch'),
  ])
  return { instance, ipmiJob, ipmiInstance, enclosure, switch: sw }
}

async function snapshot() {
  await loadSiteOverrides()
  const inv = loadInventory() as unknown as Record<string, unknown>
  return {
    sections: Object.fromEntries(SECTIONS.map((s) => [s, inv[s]])),
    overridden: overriddenSections(),
    modules: MODULES,
    templates: Object.values(TEMPLATES).map((t) => ({ id: t.id, kind: t.kind, name: `${t.vendor} ${t.model}` })),
    guests: loadInventory().nodes.map((n) => ({ vmid: n.vmid, name: n.name })),
    labels: await metricLabels(),
    prometheusInstance: loadInventory().host.prometheusInstance,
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
  try {
    await saveSection(body.section, res.value, session.user?.name ?? '?')
  } catch {
    // the stored edits could not be read — saving now would drop the other sections
    return NextResponse.json({ error: 'site edits are unavailable (database), nothing saved' }, { status: 503 })
  }
  return NextResponse.json(await snapshot())
}

export async function DELETE(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const section = req.nextUrl.searchParams.get('section')
  if (!isSection(section)) return NextResponse.json({ error: 'unknown section' }, { status: 400 })
  try {
    await resetSection(section, session.user?.name ?? '?')
  } catch {
    return NextResponse.json({ error: 'site edits are unavailable (database), nothing changed' }, { status: 503 })
  }
  return NextResponse.json(await snapshot())
}
