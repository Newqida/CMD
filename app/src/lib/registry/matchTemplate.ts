// Picking the drawing template for a device the hub discovered by itself.
//
// A snapshot says "Dell Inc." / "PowerEdge R630"; a template says vendor "Dell", model "PowerEdge R630 (8×2.5")".
// So neither side matches literally: the vendor is compared on its first word, and the model with the variant
// in brackets taken off. Several variants of one model (8 or 10 bays) cannot be told apart from a snapshot —
// the first by id is taken, and the person sees which one in the proposal and can change it.

import { BUILTIN, type DeviceTemplate } from '@/lib/devices'

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
const firstWord = (s: string) => norm(s).split(' ')[0] ?? ''
/** the model without the variant in brackets: "PowerEdge R630 (8×2.5")" → "poweredge r630" */
const baseModel = (s: string) => norm(s).replace(/\s*\(.*$/, '')

export interface TemplateMatch { id: string; template: DeviceTemplate; exact: boolean }

/** The template for this vendor and model, or null when nothing fits. */
export function matchTemplate(vendor: string | null | undefined, model: string | null | undefined): TemplateMatch | null {
  const v = firstWord(vendor ?? '')
  const m = baseModel(model ?? '')
  if (!m) return null
  const hits = Object.entries(BUILTIN)
    .filter(([, t]) => (!v || firstWord(t.vendor ?? '') === v) && baseModel(t.model ?? '') === m)
    .sort(([a], [b]) => a.localeCompare(b))
  if (hits.length === 0) return null
  const [id, template] = hits[0]
  return { id, template, exact: hits.length === 1 }
}
