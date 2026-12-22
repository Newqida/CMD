// Where a device model appears in CMD and what CMD can read from it today — said honestly, per kind and maker.
// Rack (/inventory/rack): rack-mounted by units, desktop boxes and towers on the platform beside it.
// Infrastructure draws only monitored rack devices; what fills them with data:
//   switch — SNMP v2c (IF-MIB link/speed/traffic, BRIDGE-MIB MACs) through deploy/exporters/sw-textfile: any managed switch;
//            unmanaged ones (no SNMP) are drawn without data
//   server — temperatures/fans/power from ipmi_exporter, disks from smartctl_exporter; bays and RAID state only for
//            LSI/Dell PERC controllers (MegaCli in hw-textfile) — HPE Smart Array is not read yet
//   shelf  — bays and modules through SES on the HBA the shelf is cabled to (hw-textfile)
//   router / access point — in the connection chain, state by ping only
//   NAS (QNAP, Synology) — no IPMI; drawn without data until a NAS reader (SNMP) exists
//   tower, blade — not drawn on Infrastructure
import type { DeviceTemplate } from '@/lib/devices'

export type InfraWhat = 'nas' | 'switchSnmp' | 'switchNoSnmp' | 'serverFull' | 'serverHpe' | 'serverBasic' | 'shelfSes' | 'chain' | 'patch' | 'none'
export interface Place { rack: 'u' | 'platform'; infra: InfraWhat }

// unmanaged switches: no SNMP, nothing to read
const UNMANAGED = /\b(DES|DGS)-10\d\d|TL-SG10|TL-SG105|GS10[58]|GS116|GS3\d\dP?$|ES-|USW-Flex-Mini/i

export function placeOf(tpl: DeviceTemplate): Place {
  const desktop = 'desktop' in tpl && !!tpl.desktop
  const rack = tpl.kind === 'tower' || desktop ? 'platform' : 'u'
  const v = tpl.vendor.toLowerCase()
  let infra: InfraWhat = 'none'
  if (tpl.kind === 'switch') infra = UNMANAGED.test(tpl.model) || /\bD$/.test(tpl.model) ? 'switchNoSnmp' : 'switchSnmp'
  else if (tpl.kind === 'server' && /qnap|synology|netapp/.test(v)) infra = 'nas'
  else if (tpl.kind === 'server') infra = v === 'dell' || v === 'supermicro' ? 'serverFull' : v.startsWith('hp') ? 'serverHpe' : 'serverBasic'
  else if (tpl.kind === 'shelf') infra = 'shelfSes'
  else if (tpl.kind === 'router') infra = 'chain'
  else if (tpl.kind === 'patch') infra = 'patch'
  return { rack, infra }
}
