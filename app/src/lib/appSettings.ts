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

// Web terminal: admin-only by default. true — allow any logged-in user
// (the terminal = root SSH to hosts, enable deliberately). Read by cc-terminal through /api/config/terminal-access.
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
