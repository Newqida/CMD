// A module data collector. The level sets the polling frequency (lib/collect/index.ts → INTERVALS), storeKey — the store key
// UI blocks read the data from (useAggEntry). The module field is filled from the module file name.
export type CollectorLevel = 'fast' | 'normal' | 'ipmi' | 'slow'
export interface ModuleCollector {
  name: string
  level: CollectorLevel
  storeKey: string
  run: () => Promise<unknown>
  intervalMs?: number
}
