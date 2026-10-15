// Port → service. Only well-known ports here; site-specific ports — site.json → portNames
// (the client gets them through useInventory(), the server through loadInventory()).
export const PORT_SERVICE: Record<string, string> = {
  '22': 'SSH', '53': 'DNS', '67': 'DHCP', '80': 'HTTP', '123': 'NTP', '443': 'HTTPS', '623': 'IPMI',
  '8006': 'Proxmox API', '9993': 'ZeroTier', '3000': 'Grafana', '9090': 'Prometheus', '9093': 'Alertmanager',
  '3100': 'Loki', '9100': 'node_exporter', '9115': 'blackbox',
}

// site port names: client pages put inventory.portNames here (see FlowsTab, GuestDetailView)
let SITE: Record<string, string> = {}
export function setSitePorts(m: Record<string, string> | undefined) { if (m) SITE = m }

export function serviceName(dport: string, proto?: string, site: Record<string, string> = SITE): string {
  if (proto === 'icmp') return 'ICMP'
  if (dport === 'high') return '—'
  return site?.[dport] ?? PORT_SERVICE[dport] ?? ''
}
