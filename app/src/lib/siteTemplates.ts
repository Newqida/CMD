// Device templates of the site: data/templates/*.json on the Docker host → /data/templates (DEVICE_TEMPLATES_DIR).
// Read at most once a minute and only when a file changed; bad files are skipped with a log line.
import fs from 'node:fs'
import path from 'node:path'
import { registerTemplates, isTemplate, type DeviceTemplate } from '@/lib/devices'
import { logger } from '@/lib/logger'

const DIR = process.env.DEVICE_TEMPLATES_DIR || '/data/templates'
const RECHECK_MS = 60_000
const G = globalThis as unknown as { __cmdSiteTpl?: { at: number; sig: string; list: DeviceTemplate[] } }

export function siteTemplates(): DeviceTemplate[] {
  const now = Date.now()
  const c = G.__cmdSiteTpl
  if (c && now - c.at < RECHECK_MS) return c.list
  let files: string[] = []
  try { files = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort() } catch { /* no folder — no site templates */ }
  const sig = files.map(f => { try { return `${f}:${fs.statSync(path.join(DIR, f)).mtimeMs}` } catch { return f } }).join('|')
  if (c && c.sig === sig) { c.at = now; return c.list }
  const list: DeviceTemplate[] = []
  for (const f of files) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))
      if (isTemplate(t)) list.push(t)
      else logger.warn({ file: f }, 'site template skipped: not a valid template')
    } catch (e) { logger.warn({ file: f, err: (e as Error).message }, 'site template skipped') }
  }
  registerTemplates(list)
  G.__cmdSiteTpl = { at: now, sig, list }
  return list
}

/** drop the cache so the next call re-reads the folder (after the template editor wrote a file) */
export function forgetSiteTemplates(): void { G.__cmdSiteTpl = undefined }
