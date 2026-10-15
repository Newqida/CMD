// Порт → сервис. Здесь только общепринятые порты; порты конкретной площадки — site.json → portNames
// (клиент получает их через useInventory(), сервер — через loadInventory()).
export const PORT_SERVICE: Record<string, string> = {
  '22': 'SSH', '53': 'DNS', '67': 'DHCP', '80': 'HTTP', '123': 'NTP', '443': 'HTTPS', '623': 'IPMI',
  '8006': 'Proxmox API', '9993': 'ZeroTier', '3000': 'Grafana', '9090': 'Prometheus', '9093': 'Alertmanager',
  '3100': 'Loki', '9100': 'node_exporter', '9115': 'blackbox',
}

// имена портов площадки: клиентские страницы кладут сюда inventory.portNames (см. FlowsTab, GuestDetailView)
let SITE: Record<string, string> = {}
export function setSitePorts(m: Record<string, string> | undefined) { if (m) SITE = m }

export function serviceName(dport: string, proto?: string, site: Record<string, string> = SITE): string {
  if (proto === 'icmp') return 'ICMP'
  if (dport === 'high') return '—'
  return site?.[dport] ?? PORT_SERVICE[dport] ?? ''
}
