// Modules — optional data sources of a site. One folder per module:
//   modules/<id>/module.json — what it is: id, check (PromQL that returns data when the module is present;
//                              null — not a Prometheus module), install and hint (shown on the Site page and by
//                              scripts/discover.py), env (.env variables it needs), needsPrometheus
//   modules/<id>/collect.ts  — its collectors (optional: enclosure and switch feed the shared hardware collector)
// scripts/check-site.py and scripts/discover.py read the same module.json files. Descriptions only (client-safe):
// ./defs.ts; this file adds the collectors and is server-only.
//   modules/<id>/tile.tsx    — an optional Dashboard tile, listed in ./tiles.ts
// A new module: the folder, its import line in ./defs.ts (and in this file when it has collect.ts), its id in MODULES (lib/inventory.ts — test/modules.test.ts checks
// they match), the translation site.mod.gives.<id>.
import type { ModuleCollector } from './types'
import type { ModuleName } from '@/lib/inventory'
import { MODULE_DEFS } from './defs'
import ipmiCollect from './ipmi/collect'
import smartCollect from './smart/collect'
import flowsCollect from './flows/collect'
import gatewayCollect from './gateway/collect'
import securityCollect from './security/collect'
import probesCollect from './probes/collect'
import cloudflareCollect from './cloudflare/collect'
import zerotierCollect from './zerotier/collect'

const COLLECTORS: Record<string, ModuleCollector[]> = { ipmi: ipmiCollect, smart: smartCollect, flows: flowsCollect, gateway: gatewayCollect, security: securityCollect, probes: probesCollect, cloudflare: cloudflareCollect, zerotier: zerotierCollect }

/** every module collector, tagged with its module and whether it needs Prometheus */
export const MODULE_COLLECTORS: (ModuleCollector & { module: ModuleName; needsPrometheus: boolean })[] =
  MODULE_DEFS.flatMap((m) => (COLLECTORS[m.id] ?? []).map((c) => ({ ...c, module: m.id as ModuleName, needsPrometheus: m.needsPrometheus })))
