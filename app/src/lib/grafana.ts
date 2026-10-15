// Ссылки на дашборды Grafana. Адрес Grafana — site.json → grafana.url (пусто — ссылки не показываются).
// uid дашбордов по умолчанию — cmd-<раздел>; свои uid задаются в site.json → grafana.dashboards { раздел: uid }.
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
