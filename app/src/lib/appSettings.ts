import { prisma } from './prisma'

// Key-value wrapper over the AppSetting table. Typed getters
// for every known key — new ones are added here + in schema.prisma
// (the schema itself is key-value, the semantics are fixed in this file).

const DEMO_MODE_KEY = 'demoMode'
const NOTIFICATIONS_KEY = 'notificationsEnabled'

export async function isDemoMode(): Promise<boolean> {
  const s = await prisma.appSetting.findUnique({ where: { key: DEMO_MODE_KEY } })
  return s?.value === 'true'
}

export async function setDemoMode(enabled: boolean, updatedBy: string): Promise<void> {
  await prisma.appSetting.upsert({
    where:  { key: DEMO_MODE_KEY },
    update: { value: String(enabled), updatedBy },
    create: { key: DEMO_MODE_KEY, value: String(enabled), updatedBy },
  })
}

// Notifications enabled — hides the Telegram section in /settings when false.
// The backend (Ansible alert-notify playbook + systemd timer on Proxmox) keeps
// working independently — this flag is about UI visibility only.
// Default = false (the feature is hidden until enabled).
export async function isNotificationsEnabled(): Promise<boolean> {
  const s = await prisma.appSetting.findUnique({ where: { key: NOTIFICATIONS_KEY } })
  return s?.value === 'true'
}

export async function setNotificationsEnabled(enabled: boolean, updatedBy: string): Promise<void> {
  await prisma.appSetting.upsert({
    where:  { key: NOTIFICATIONS_KEY },
    update: { value: String(enabled), updatedBy },
    create: { key: NOTIFICATIONS_KEY, value: String(enabled), updatedBy },
  })
}

// Web terminal: admin-only by default. true — editors too (the terminal = root SSH to hosts, enable deliberately).
// Never viewers, whatever this says: a read-only role with a root shell is not read-only. The key keeps its old
// name so a site that had it on keeps it on — for editors. Read by cc-terminal through /api/config/terminal-access.
const TERMINAL_ALL_KEY = 'terminalAllUsers'
export async function isTerminalForAll(): Promise<boolean> {
  const s = await prisma.appSetting.findUnique({ where: { key: TERMINAL_ALL_KEY } })
  return s?.value === 'true'
}
export async function setTerminalForAll(enabled: boolean, updatedBy: string): Promise<void> {
  await prisma.appSetting.upsert({
    where:  { key: TERMINAL_ALL_KEY },
    update: { value: String(enabled), updatedBy },
    create: { key: TERMINAL_ALL_KEY, value: String(enabled), updatedBy },
  })
}

// The map on the first screen: drawn by itself once at least one agent reports, because only then is there
// more than one machine to put on it. With CMD alone the first screen is that machine's dashboard, unless an
// admin turns this on to see the map anyway. Default = false.
const MAP_ALWAYS_KEY = 'mapAlways'
export async function isMapAlways(): Promise<boolean> {
  const s = await prisma.appSetting.findUnique({ where: { key: MAP_ALWAYS_KEY } })
  return s?.value === 'true'
}
export async function setMapAlways(enabled: boolean, updatedBy: string): Promise<void> {
  await prisma.appSetting.upsert({
    where:  { key: MAP_ALWAYS_KEY },
    update: { value: String(enabled), updatedBy },
    create: { key: MAP_ALWAYS_KEY, value: String(enabled), updatedBy },
  })
}
