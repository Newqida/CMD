// Реестр модулей — единственное место, где описано, что такое модуль:
//   id      — имя (оно же ключ в site.json → modules и поле module у сборщика в lib/collect/index.ts)
//   check   — запрос PromQL, который возвращает хотя бы один ряд, когда данные модуля есть (null — данных в Prometheus нет)
//   install — что поставить, чтобы данные появились (показывается на странице «Площадка»)
//   env     — переменные .env, без которых модуль не работает
// Данные лежат в modules.json, потому что тот же файл читают scripts/check-site.py и scripts/discover.py.
// Новый модуль: строка в modules.json + имя в MODULES (lib/inventory.ts) + сборщик с полем module + перевод site.mod.gives.<id>.
import list from './modules.json'

export interface ModuleDef { id: string; check: string | null; install: string; env: string[] }
export const MODULE_DEFS = list as ModuleDef[]
export const moduleDef = (id: string): ModuleDef | undefined => MODULE_DEFS.find((m) => m.id === id)
