import { prisma } from './prisma'

// key-value обёртка над AppSetting таблицей. Держим типизированные getters
// для каждого известного ключа — новые добавляются здесь + в schema.prisma
// (schema сам key-value, но в этом файле фиксируем semantics).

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

// Notifications enabled — прячет Telegram-секцию в /settings когда false.
// Backend (Ansible alert-notify playbook + systemd timer на Proxmox) при этом
// продолжает работать независимо — этот flag только про UI видимость.
// Default = false (feature скрыта пока не включена).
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

// Веб-терминал: по умолчанию только admin. true — разрешить любому вошедшему пользователю
// (терминал = root по SSH на хосты, включать осознанно). Читает cc-terminal через /api/config/terminal-access.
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
