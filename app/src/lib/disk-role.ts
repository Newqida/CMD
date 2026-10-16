// A disk role → a dictionary key; the caption is translated in the UI (infrastructure.hw.role.*).
// Roles come from the storage layout ("<pool>: raidz", "<pool>: special+log", "system" — lib/collect/storageLayout.ts)
// or from a hand-written disk_role label in prometheus.yml — both forms are understood.
export type DiskRoleKey = 'raidz' | 'mirror' | 'stripe' | 'special' | 'log' | 'l2arc' | 'spare' | 'dedup' | 'system' | 'unknown'

export function roleKey(role: string): DiskRoleKey {
  const r = role.toLowerCase()
  if (r.includes('raidz') || r.includes('draid')) return 'raidz'
  if (r.includes('special')) return 'special'
  if (r.includes('l2arc') || r.includes('cache')) return 'l2arc'
  if (r.includes('log')) return 'log'
  if (r.includes('spare')) return 'spare'
  if (r.includes('dedup')) return 'dedup'
  if (r.includes('mirror')) return 'mirror'
  if (r.includes('stripe')) return 'stripe'
  if (r.includes('system') || r.includes('perc') || r.includes('raid')) return 'system'
  return 'unknown'
}
