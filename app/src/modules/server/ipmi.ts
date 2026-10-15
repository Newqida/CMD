// Модуль ipmi — датчики сервера через ipmi_exporter: температуры и вентиляторы, мощность, температуры hwmon.
import type { ModuleCollector } from './types'
import { collectThermal, collectPower } from '@/lib/collect/collectors/normal'
import { collectHostTemps } from '@/lib/collect/collectors/slow'

const collectors: ModuleCollector[] = [
  { name: 'thermal', level: 'ipmi', storeKey: 'ipmi.thermal', run: collectThermal },
  { name: 'host-temps', level: 'slow', storeKey: 'slow.hostTemps', run: collectHostTemps },
  { name: 'power', level: 'slow', storeKey: 'slow.power', run: collectPower },
]
export default collectors
