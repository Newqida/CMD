// Сборщики модулей. Один файл — один модуль (имя файла = id из modules.json). Модули enclosure и switch своих
// сборщиков не имеют: их данные собирает общий сборщик схемы железа (hardware), он сам проверяет, включены ли они.
// Добавить модуль:
//   1. строка в modules.json (id, check — PromQL «данные есть», install, env) и имя в MODULES (lib/inventory.ts);
//   2. функция сбора и файл modules/server/<id>.ts со списком сборщиков; импорт и ключ в BY_MODULE ниже;
//   3. блок интерфейса читает данные через useAggEntry('<storeKey>') и скрывается, если модуль выключен (useModules);
//   4. переводы site.mod.gives.<id> на трёх языках; проверка — python3 scripts/check-site.py.
import type { ModuleName } from '@/lib/inventory'
import type { ModuleCollector } from './types'
import ipmi from './ipmi'
import smart from './smart'
import probes from './probes'
import gateway from './gateway'
import flows from './flows'
import security from './security'
import cloudflare from './cloudflare'
import zerotier from './zerotier'

const BY_MODULE: Partial<Record<ModuleName, ModuleCollector[]>> = { ipmi, smart, probes, gateway, flows, security, cloudflare, zerotier }

export const MODULE_COLLECTORS: (ModuleCollector & { module: ModuleName })[] =
  (Object.entries(BY_MODULE) as [ModuleName, ModuleCollector[]][]).flatMap(([module, list]) => list.map((c) => ({ ...c, module })))
