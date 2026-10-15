// Module collectors. One file — one module (file name = id from modules.json). The enclosure and switch modules have
// no collectors of their own: their data is gathered by the shared hardware diagram collector, which checks whether they are enabled.
// Adding a module:
//   1. a line in modules.json (id, check — PromQL "data exists", install, env) and the name in MODULES (lib/inventory.ts);
//   2. a collect function and the file modules/server/<id>.ts with the collector list; import and key in BY_MODULE below;
//   3. the UI block reads data through useAggEntry('<storeKey>') and hides when the module is disabled (useModules);
//   4. translations site.mod.gives.<id> in three languages; check — python3 scripts/check-site.py.
import type { ModuleName } from '@/lib/inventory'
import type { ModuleCollector } from './types'
import ipmi from './ipmi'
import smart from './smart'
import probes from './probes'
import gateway from './gateway'
import flows from './flows'
import security from './security'
import cloudflare from './cloudflare'
import zerotier from './zerotier'

const BY_MODULE: Partial<Record<ModuleName, ModuleCollector[]>> = { ipmi, smart, probes, gateway, flows, security, cloudflare, zerotier }

export const MODULE_COLLECTORS: (ModuleCollector & { module: ModuleName })[] =
  (Object.entries(BY_MODULE) as [ModuleName, ModuleCollector[]][]).flatMap(([module, list]) => list.map((c) => ({ ...c, module })))
