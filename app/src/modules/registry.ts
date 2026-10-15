// Module registry — the one place that defines what a module is:
//   id      — the name (also the key in site.json → modules and the module field of a collector in lib/collect/index.ts)
//   check   — a PromQL query that returns at least one series when the module has data (null — no data in Prometheus)
//   install — what to install so the data appears (shown on the Site page)
//   env     — .env variables the module cannot work without
// The data lives in modules.json because scripts/check-site.py and scripts/discover.py read the same file.
// A new module: a line in modules.json + a name in MODULES (lib/inventory.ts) + a collector with the module field + the translation site.mod.gives.<id>.
import list from './modules.json'

export interface ModuleDef { id: string; check: string | null; install: string; env: string[] }
export const MODULE_DEFS = list as ModuleDef[]
export const moduleDef = (id: string): ModuleDef | undefined => MODULE_DEFS.find((m) => m.id === id)
