// Links to Grafana dashboards. The Grafana address — site.json → grafana.url (empty — no links).
// Default dashboard uids are cmd-<section>; your own uids go into site.json → grafana.dashboards { section: uid }.
export const GRAFANA_DASHBOARDS = {
  overview: 'cmd-overview',
  ipmi: 'cmd-ipmi',
  smart: 'cmd-smart',
  proxmox: 'cmd-proxmox',
  zfs: 'cmd-zfs',
  blackbox: 'cmd-blackbox',
  gateway: 'cmd-gateway',
} as const

export type GrafanaDashboard = keyof typeof GRAFANA_DASHBOARDS

export function grafanaUrl(base: string, d: GrafanaDashboard, own?: Partial<Record<string, string>>): string {
  return `${base.replace(/\/$/, '')}/d/${own?.[d] ?? GRAFANA_DASHBOARDS[d]}`
}
