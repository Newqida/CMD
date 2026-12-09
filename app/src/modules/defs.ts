// Module descriptions (modules/<id>/module.json) — no server code here, so client pages (Site) can import it.
// The collectors of the modules are in ./index.ts (server only).
import ipmiDef from './ipmi/module.json'
import smartDef from './smart/module.json'
import enclosureDef from './enclosure/module.json'
import switchDef from './switch/module.json'
import flowsDef from './flows/module.json'
import gatewayDef from './gateway/module.json'
import securityDef from './security/module.json'
import probesDef from './probes/module.json'
import cloudflareDef from './cloudflare/module.json'
import zerotierDef from './zerotier/module.json'
// features rather than data sources: they act on machines, so a site switches them on deliberately
import scriptsDef from './scripts/module.json'
import terminalDef from './terminal/module.json'
import firewallDef from './firewall/module.json'

export interface ModuleJson { id: string; check: string | null; install: string; hint: string; env: string[]; needsPrometheus: boolean }

export const MODULE_DEFS: ModuleJson[] = [
  ipmiDef as ModuleJson,
  smartDef as ModuleJson,
  enclosureDef as ModuleJson,
  switchDef as ModuleJson,
  flowsDef as ModuleJson,
  gatewayDef as ModuleJson,
  securityDef as ModuleJson,
  probesDef as ModuleJson,
  cloudflareDef as ModuleJson,
  zerotierDef as ModuleJson,
  scriptsDef as ModuleJson,
  terminalDef as ModuleJson,
  firewallDef as ModuleJson,
]

export const moduleDef = (id: string): ModuleJson | undefined => MODULE_DEFS.find((m) => m.id === id)
