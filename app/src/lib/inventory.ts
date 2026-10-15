import fs from 'fs'
import path from 'path'
import type { RackEntry } from '@/lib/devices'

// Инвентарь площадки — single source of truth для non-secret конфигурации.
// Файл монтируется в контейнер как volume (`/inventory.json` внутри cc-app,
// см. docker-compose.yml). Если файла нет — используем встроенные defaults
// (текущая pve-топология), чтобы CI билд не падал.
//
// Vision: [[cmd-portable-deploy-vision]] — bootstrap CMD на новом сервере
// через один config. Для новой инфраструктуры достаточно поменять inventory.json,
// код не трогать.
//
// Что живёт в inventory:
//   - host: physical server metadata + prometheus instance label
//   - prometheus.url — endpoint (override через PROMETHEUS_URL env всё ещё работает)
//   - external: Cloudflare / ZeroTier / iDRAC → hardcoded ноды на карте
//   - power.blockedVmids: gateway + self-host, где power actions запрещены
//
// НЕ в inventory (остаются в env):
//   - PROXMOX_HOST/TOKEN — секреты
//   - ADMIN_USERNAME/PASSWORD — auth
//   - DATABASE_URL — infra secret
//   - NEXTAUTH_SECRET — secret

export interface HostInventory {
  name:               string   // Proxmox node name, e.g. "pve"
  displayName:        string   // человекочитаемое, e.g. "сервер · pve"
  ip:                 string
  cpuModel:           string
  ram:                string
  pveVer:             string
  prometheusInstance: string   // как назван host в prometheus scrape targets
}

export interface PrometheusInventory {
  url: string
}

export interface AlertmanagerInventory {
  url: string
}

export interface ExternalInventory {
  cloudflare: { domain: string; role?: string }
  zerotier:   { network: string; role?: string; members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[] }
  idrac:      { ip: string; role?: string }
}

export interface PowerInventory {
  /** VMID, для которых power actions заблокированы: gateway (SPOF) и self-host cc-app. */
  blockedVmids: number[]
}

// Одна нода топологии (CT/VM). Заполняется автоматически `scripts/audit.sh`
// из Proxmox API (tag=VLAN, ip из net0.config). domain/instance — overlay,
// который Proxmox не отдаёт: домен из Cloudflare/nginx, instance — label
// в Prometheus scrape (обычно `ct{vmid}-{name}`).
export interface NodeInventory {
  vmid:      number
  name:      string
  type:      'lxc' | 'qemu'
  vlan:      number | null
  ip:        string | null
  status?:   string
  domain?:   string | null
  instance?: string | null
}

export interface VlanInventory {
  id:     number
  name:   string
  subnet: string
}

// ── Описание площадки (site.json, заполняется руками; шаблон — site.example.json) ──────────────
// Всё, что привязано к конкретной лаборатории: шлюз, сетевые устройства, публичные сайты, имена портов.
// В коде этих значений быть не должно — при переносе CMD на другое железо меняется только site.json.

export interface GatewayInventory {
  vmid:    number                 // гость-шлюз (0 — шлюза-гостя нет)
  ips:     string[]               // адреса шлюза во всех сетях
  sshHost: string                 // user@ip для вкладки Firewall (forced-command ключ)
  zones:   { device: string; zone: string; vlan: number | null }[]   // интерфейс шлюза → сеть
}

export type DeviceKind = 'router' | 'ap' | 'switch' | 'bmc' | 'server' | 'gateway' | 'pc' | 'other'
export interface DeviceInventory {
  id:    string
  kind:  DeviceKind
  name:  string
  ip?:   string
  macs?: string[]                 // по ним порты свитча подписываются именем устройства
}

export interface ServiceInventory {
  domain: string
  title:  string
  backend:
    | { kind: 'guest'; vmid: number; port: number }
    | { kind: 'host'; port: number }
    | { kind: 'static' }
    | { kind: 'unknown' }   // домен найден в DNS или в журнале nginx, но в site.json не описан
}

/** Своя плитка: значение первого ряда запроса; warn/bad — пороги, от которых число желтеет и краснеет. */
export interface CustomTile { title: string; query: string; unit?: string; warn?: number; bad?: number; decimals?: number }

export interface StackInventory { prometheusVmid?: number; grafanaVmid?: number; cmdVmid?: number }

export interface Pos { x: number; y: number }

export interface Inventory {
  host:         HostInventory
  prometheus:   PrometheusInventory
  alertmanager: AlertmanagerInventory
  external:     ExternalInventory
  power:        PowerInventory
  /** Топология — авто-генерится `scripts/audit.sh`. Единый источник vlan/ip/
   *  instance для карты и overview (раньше дублировалось хардкодом в TSX). */
  nodes:        NodeInventory[]
  vlans:        VlanInventory[]
  gateway:      GatewayInventory
  devices:      DeviceInventory[]
  services:     ServiceInventory[]
  /** порт → имя сервиса, дополняет общий список из lib/ports.ts */
  portNames:    Record<string, string>
  stack:        StackInventory
  /** модули: какие источники данных есть на площадке. Нет ключа = включён. См. MODULES ниже. */
  modules:      Record<string, boolean>
  /** устройства на схеме железа и их шаблоны (lib/devices.ts) */
  rack:         RackEntry[]
  loki:         { url: string }
  /** свои плитки на Dashboard: запрос PromQL → число (правятся в редакторе площадки) */
  customTiles?: CustomTile[]
  /** Grafana: адрес для ссылок «подробно»; пусто — ссылки не показываются */
  /** адрес Grafana и, если у дашбордов свои uid, — { раздел: uid } (по умолчанию cmd-<раздел>) */
  grafana:      { url: string; dashboards?: Record<string, string> }
  /** цели Prometheus, которые выключены намеренно (не считать сбоем) */
  expectedDown: string[]
  /** Стартовая раскладка карты (percent 0..100), keyed by nodeId
   *  ('lxc:110', 'host:pve', 'vlan:10', ...). Пользовательский drag
   *  сохраняется в БД (NodePosition) и переопределяет это. */
  positions:    Record<string, Pos>
}

// Значения по умолчанию — пустые: всё про конкретную площадку приходит из inventory.json (scripts/audit.sh)
// и site.json. Адрес узла Proxmox при отсутствии файлов берётся из переменных окружения.
const DEFAULT_INVENTORY: Inventory = {
  host: {
    name:               process.env.PROXMOX_NODE ?? '',
    displayName:        process.env.PROXMOX_NODE ?? '',
    ip:                 process.env.PROXMOX_HOST ?? '',
    cpuModel:           '',
    ram:                '',
    pveVer:             '',
    prometheusInstance: '',
  },
  prometheus:   { url: '' },
  alertmanager: { url: '' },
  external: {
    cloudflare: { domain: '' },
    zerotier:   { network: '' },
    idrac:      { ip: '' },
  },
  power: { blockedVmids: [] },
  nodes: [],
  vlans: [],
  gateway:   { vmid: 0, ips: [], sshHost: '', zones: [] },
  devices:   [],
  services:  [],
  portNames: {},
  stack:     {},
  rack:      [],
  modules:   {},
  loki:      { url: '' },
  grafana:   { url: '' },
  expectedDown: [],
  positions: {},
}

// Ищем в этом порядке (первый найденный побеждает):
//   1. $INVENTORY_PATH (для тестов)
//   2. /inventory.json (docker volume mount)
//   3. /opt/command-center/inventory.json (host path в проекте)
//   4. process.cwd()/inventory.json (dev — рядом с package.json)
function candidatePaths(): string[] {
  const paths: string[] = []
  if (process.env.INVENTORY_PATH) paths.push(process.env.INVENTORY_PATH)
  paths.push('/inventory.json')
  paths.push('/opt/command-center/inventory.json')
  paths.push(path.join(process.cwd(), 'inventory.json'))
  return paths
}

// site.json — ручное описание площадки, накладывается поверх inventory.json (тот перегенерируется scripts/audit.sh).
// Ищем: $SITE_PATH → /site.json (docker volume) → /opt/command-center/site.json → ./site.json
function applySite(inv: Inventory): Inventory {
  const paths = [process.env.SITE_PATH, '/site.json', '/opt/command-center/site.json', path.join(process.cwd(), 'site.json')]
  for (const p of paths) {
    if (!p) continue
    try {
      if (!fs.existsSync(p)) continue
      const site = JSON.parse(fs.readFileSync(p, 'utf-8')) as Record<string, unknown>
      const out = { ...inv } as unknown as Record<string, unknown>
      for (const [k, v] of Object.entries(site)) {
        if (k.startsWith('_')) continue                       // _comment и т.п.
        const cur = out[k]
        out[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)
          ? { ...(cur as object), ...(v as object) }
          : v
      }
      return applyOverrides(out as unknown as Inventory)
    } catch { /* try next */ }
  }
  return applyOverrides(inv)
}

// Правки, сделанные в редакторе площадки (lib/site/store.ts кладёт их в память процесса): раздел заменяется целиком.
const SITE_G = globalThis as unknown as { __cmdSiteOverrides?: Record<string, unknown>; __cmdSiteVersion?: number }
function applyOverrides(inv: Inventory): Inventory {
  const ov = SITE_G.__cmdSiteOverrides
  return ov && Object.keys(ov).length ? ({ ...inv, ...ov } as Inventory) : inv
}

// Модули — что есть на площадке. Выключенный модуль: его коллектор не опрашивается, блоки в интерфейсе скрыты.
//   ipmi       — BMC сервера через ipmi_exporter (вентиляторы, БП, температура, мощность)
//   smart      — smartctl_exporter (здоровье дисков)
//   enclosure  — дисковая полка и бэкплейн сервера (hw-textfile.py: SES, SAS-линии)
//   switch     — управляемый свитч по SNMP (sw-textfile.py)
//   flows      — «кто → кому → порт» (flow-exporter.py на шлюзе, conntrack)
//   gateway    — шлюз: nginx-exporter, логи nginx в Loki, трафик по сетям
//   security   — fail2ban_exporter + журнал файрвола в Loki
//   probes     — blackbox_exporter (доступность, SSL)
//   cloudflare — DNS и аналитика Cloudflare (вкладка Domain)
//   zerotier   — вкладка VPN
export const MODULES = ['ipmi', 'smart', 'enclosure', 'switch', 'flows', 'gateway', 'security', 'probes', 'cloudflare', 'zerotier'] as const
export type ModuleName = (typeof MODULES)[number]
/** Задан ли адрес Prometheus (переменная окружения или конфиг). Без него работает только то, что берётся из Proxmox. */
/** Вход в Prometheus (basic auth), если он закрыт паролем: PROMETHEUS_USER + PROMETHEUS_PASSWORD в .env. */
export function prometheusAuth(): { username: string; password: string } | undefined {
  const username = process.env.PROMETHEUS_USER, password = process.env.PROMETHEUS_PASSWORD
  return username && password ? { username, password } : undefined
}

export function prometheusConfigured(inv: Pick<Inventory, 'prometheus'> = loadInventory()): boolean {
  return !!(process.env.PROMETHEUS_URL || inv.prometheus?.url)
}

export function moduleOn(name: ModuleName, inv: Pick<Inventory, 'modules'> = loadInventory()): boolean {
  return inv.modules?.[name] !== false
}

/** Метка instance у node_exporter сервера Proxmox. */
export function hostInstance(inv: Inventory = loadInventory()): string {
  return process.env.HOST_TEMPS_HOST || inv.host.prometheusInstance || inv.rack.find((r) => r.metrics?.instance)?.metrics?.instance || ''
}

/** Метка instance у node_exporter гостя-шлюза (из inventory.json → nodes[].instance). */
export function gatewayInstance(inv: Inventory = loadInventory()): string {
  return inv.nodes.find((n) => n.vmid === inv.gateway.vmid)?.instance ?? ''
}

/** Селектор основного пула ZFS для PromQL: заданный в rack[].pool либо «любой, кроме системного». */
export function poolSelector(inv: Inventory = loadInventory()): string {
  const pool = inv.rack.find((r) => r.pool)?.pool
  return pool ? `zpool="${pool}"` : 'zpool!="rpool"'
}

/** ip входит в сеть cidr (IPv4). */
export function ipInCidr(ip: string, cidr: string): boolean {
  const [net, bitsRaw] = cidr.split('/')
  const bits = Number(bitsRaw ?? 32)
  const toInt = (a: string) => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(net)) return false
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (toInt(ip) & mask) === (toInt(net) & mask)
}

let cached: Inventory | null = null
let cachedAt = 0
let cachedVersion = -1
const CACHE_TTL_MS = 30_000

// Читаем один раз с TTL. Изменения inventory.json подхватятся через 30s без
// рестарта — для hot-swap host в dev. В prod perf-cost минимален (1 fs read/30s).
export function loadInventory(): Inventory {
  const now = Date.now()
  const version = SITE_G.__cmdSiteVersion ?? 0
  if (cached && now - cachedAt < CACHE_TTL_MS && cachedVersion === version) return cached
  cachedVersion = version

  for (const p of candidatePaths()) {
    try {
      if (!fs.existsSync(p)) continue
      const raw = fs.readFileSync(p, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<Inventory>
      // Deep-merge с defaults чтобы missing поля не ломали код.
      cached = {
        host:         { ...DEFAULT_INVENTORY.host,         ...(parsed.host ?? {}) },
        prometheus:   { ...DEFAULT_INVENTORY.prometheus,   ...(parsed.prometheus ?? {}) },
        alertmanager: { ...DEFAULT_INVENTORY.alertmanager, ...(parsed.alertmanager ?? {}) },
        external: {
          cloudflare: { ...DEFAULT_INVENTORY.external.cloudflare, ...(parsed.external?.cloudflare ?? {}) },
          zerotier:   { ...DEFAULT_INVENTORY.external.zerotier,   ...(parsed.external?.zerotier   ?? {}) },
          idrac:      { ...DEFAULT_INVENTORY.external.idrac,      ...(parsed.external?.idrac      ?? {}) },
        },
        power: { ...DEFAULT_INVENTORY.power, ...(parsed.power ?? {}) },
        nodes: parsed.nodes ?? DEFAULT_INVENTORY.nodes,
        vlans: parsed.vlans ?? DEFAULT_INVENTORY.vlans,
        positions: parsed.positions ?? DEFAULT_INVENTORY.positions,
        gateway:   { ...DEFAULT_INVENTORY.gateway, ...(parsed.gateway ?? {}) },
        devices:   parsed.devices ?? [],
        services:  parsed.services ?? [],
        portNames: parsed.portNames ?? {},
        stack:     parsed.stack ?? {},
        rack:      parsed.rack ?? [],
        modules:   parsed.modules ?? {},
        loki:      parsed.loki ?? DEFAULT_INVENTORY.loki,
        grafana:   parsed.grafana ?? DEFAULT_INVENTORY.grafana,
        expectedDown: parsed.expectedDown ?? [],
      }
      cached = applySite(cached)
      cachedAt = now
      return cached
    } catch { /* try next */ }
  }
  cached = applySite(DEFAULT_INVENTORY)
  cachedAt = now
  return cached
}
