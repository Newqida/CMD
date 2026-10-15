// Метка disk_role из Prometheus (smartctl_exporter) → ключ словаря; подпись переводится в UI (infrastructure.hw.role.*).
export type DiskRoleKey = 'raidz' | 'special' | 'l2arc' | 'system' | 'unknown'

export function roleKey(role: string): DiskRoleKey {
  if (role.includes('raidz')) return 'raidz'
  if (role.includes('special')) return 'special'
  if (role.includes('L2ARC')) return 'l2arc'
  if (role.includes('PERC')) return 'system'
  return 'unknown'
}
