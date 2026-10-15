// Сборщик данных модуля. Уровень задаёт частоту опроса (lib/collect/index.ts → INTERVALS), storeKey — ключ в хранилище,
// из которого блоки интерфейса читают данные (useAggEntry). Поле module проставляется из имени файла модуля.
export type CollectorLevel = 'fast' | 'normal' | 'ipmi' | 'slow'
export interface ModuleCollector {
  name: string
  level: CollectorLevel
  storeKey: string
  run: () => Promise<unknown>
  intervalMs?: number
}
