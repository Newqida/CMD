import BackupSection from './BackupSection'
import { useTranslations } from 'next-intl'
import HostShutdownSection from './HostShutdownSection'
import UsersSection from './UsersSection'
import NotificationsSection from './NotificationsSection'
import SettingsTabs, { type SettingsTab } from './SettingsTabs'
import ThemeToggle from '@/components/ThemeToggle'
import PaletteSelector from '@/components/PaletteSelector'
import PresetSelector from '@/components/PresetSelector'
import SettingToggle from '@/components/SettingToggle'
import LocaleSwitcher from '@/components/LocaleSwitcher'
import PageHeading from '@/components/layout/PageHeading'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getTranslations } from 'next-intl/server'
import { isNotificationsEnabled } from '@/lib/appSettings'

export const dynamic = 'force-dynamic'

function normalizeTab(raw: string | undefined, isAdmin: boolean): SettingsTab {
  if (raw === 'configure') return 'configure'
  if (raw === 'access' && isAdmin) return 'access'
  return 'installed'
}

export default async function SettingsPage(
  props: {
    searchParams: Promise<{ tab?: string }>
  }
) {
  const searchParams = await props.searchParams
  const session = await getServerSession(authOptions)
  const isAdmin = session?.user?.role === 'admin'
  const tab = normalizeTab(searchParams.tab, isAdmin)
  const t = await getTranslations('settings')
  const notifEnabled = isAdmin ? await isNotificationsEnabled() : false

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <PageHeading english={t('title')} kanji="設定" />
      <SettingsTabs current={tab} isAdmin={isAdmin} />

      {tab === 'installed' && <InstalledTab isAdmin={isAdmin} t={t} />}
      {tab === 'access'    && isAdmin && <AccessTab t={t} />}
      {tab === 'configure' && (
        <ConfigureTab isAdmin={isAdmin} notifEnabled={notifEnabled} t={t} />
      )}
      <SettingsFooter />
    </div>
  )
}

type T = Awaited<ReturnType<typeof getTranslations<'settings'>>>

function InstalledTab({ isAdmin, t }: { isAdmin: boolean; t: T }) {
  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border rounded divide-y divide-border">
        <SectionHeader label={t('sections.appearance')} />
        <Row title={t('appearance.themeMode')}>
          <ThemeToggle />
        </Row>
        <Row title={t('appearance.palette')}>
          <PaletteSelector />
        </Row>
        <Row title={t('appearance.preset')}>
          <PresetSelector />
        </Row>
      </div>

      <div className="bg-surface border border-border rounded divide-y divide-border">
        <SectionHeader label={t('sections.language')} />
        <Row title={t('language.label')}>
          <LocaleSwitcher />
        </Row>
      </div>

      <ProxmoxCard />
      <StackCard />
      <BackupSection />
      {isAdmin && <HostShutdownSection />}
      <InfraCard />
      <FaqSection t={t} />
    </div>
  )
}

function AccessTab({ t }: { t: T }) {
  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border rounded divide-y divide-border">
        <SectionHeader label={t('sections.accessAdmin')} />
        <Row title={t('demoMode.label')} hint={t('demoMode.hint')}>
          <SettingToggle endpoint="/api/settings/demo-mode" labelKey="toggleDemo" onClass="bg-yellow-500/70" />
        </Row>
      </div>
      <UsersSection />
    </div>
  )
}

function ConfigureTab({
  isAdmin,
  notifEnabled,
  t,
}: {
  isAdmin: boolean
  notifEnabled: boolean
  t: T
}) {
  return (
    <div className="space-y-6">
      {/* Notifications module — admin-only. The toggle row is always rendered,
          the NotificationsSection itself only when enabled. */}
      {isAdmin && (
        <div className="bg-surface border border-border rounded divide-y divide-border">
          <SectionHeader label={t('notifications.title')} />
          <Row title={t('notifications.toggleLabel')} hint={t('notifications.hint')}>
            <SettingToggle endpoint="/api/settings/notifications-enabled" labelKey="toggleNotif" refresh />
          </Row>
        </div>
      )}
      {isAdmin && notifEnabled && <NotificationsSection />}

      {/* Web terminal: admin-only by default */}
      {isAdmin && (
        <div className="bg-surface border border-border rounded divide-y divide-border">
          <SectionHeader label={t('terminalAccess.title')} />
          <Row title={t('terminalAccess.toggleLabel')} hint={t('terminalAccess.hint')}>
            <SettingToggle endpoint="/api/settings/terminal-access" labelKey="toggleTerminal" onClass="bg-yellow-500/70" refresh />
          </Row>
        </div>
      )}

      {!isAdmin && (
        <div className="bg-surface border border-border rounded px-4 py-6 text-text-muted text-xs text-center">
          {/* Regular users do not see the add-on toggles */}
          —
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

function SectionHeader({ label }: { label: string }) {
  return (
    <div className="px-4 py-3">
      <span className="text-text-muted text-xs">{label}</span>
    </div>
  )
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-3 flex items-center justify-between gap-4">
      <div>
        <p className="text-text-primary text-body">{title}</p>
        {hint && <p className="text-text-muted text-xs">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

function ProxmoxCard() {
  const tu = useTranslations('ui')
  return (
    <div className="bg-surface border border-border rounded divide-y divide-border">
      <SectionHeader label="Proxmox" />
      <div className="px-4 py-3 flex items-center justify-between">
        <div>
          <p className="text-text-primary text-body">{tu('set.host')}</p>
          <p className="text-text-muted text-xs font-mono">{process.env.PROXMOX_HOST ?? '—'}:{process.env.PROXMOX_PORT ?? '8006'}</p>
        </div>
        <span className="text-body text-accent border border-accent/30 px-2 py-0.5 rounded">{tu('set.connected')}</span>
      </div>
      <div className="px-4 py-3 flex items-center justify-between">
        <div>
          <p className="text-text-primary text-body">{tu('set.apiToken')}</p>
          <p className="text-text-muted text-xs font-mono">{process.env.PROXMOX_TOKEN_ID ?? '—'}</p>
        </div>
        <span className="text-body text-accent border border-accent/30 px-2 py-0.5 rounded">PVEAuditor</span>
      </div>
      <div className="px-4 py-3 flex items-center justify-between">
        <div>
          <p className="text-text-primary text-body">{tu('set.node')}</p>
          <p className="text-text-muted text-xs font-mono">{process.env.PROXMOX_NODE ?? '—'}</p>
        </div>
      </div>
    </div>
  )
}

function StackCard() {
  const tu = useTranslations('ui')
  return (
    <div className="bg-surface border border-border rounded divide-y divide-border">
      <SectionHeader label={tu('set.stack')} />
      <StackRow label="Next.js"    value="14.2.5" />
      <StackRow label="PostgreSQL" value="16.x" />
      <StackRow label="Docker"     value="29.6.1" />
      <StackRow label="Prisma"     value="5.x" />
    </div>
  )
}

function StackRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3 flex items-center justify-between">
      <p className="text-text-primary text-body">{label}</p>
      <span className="text-text-muted text-xs font-mono">{value}</span>
    </div>
  )
}

function InfraCard() {
  const tu = useTranslations('ui')
  return (
    <div className="bg-surface border border-border rounded divide-y divide-border">
      <SectionHeader label={tu('set.infra')} />
      <StackRow label={tu('set.domain')} value={process.env.NEXTAUTH_URL ?? '—'} />
    </div>
  )
}

function FaqSection({ t }: { t: T }) {
  const items: Array<{ q: string; a: string }> = [
    { q: t('faq.q1'), a: t('faq.a1') },
    { q: t('faq.q2'), a: t('faq.a2') },
    { q: t('faq.q3'), a: t('faq.a3') },
    { q: t('faq.q4'), a: t('faq.a4') },
    { q: t('faq.q5'), a: t('faq.a5') },
  ]
  return (
    <div className="bg-surface border border-border rounded divide-y divide-border">
      <SectionHeader label={t('sections.faq')} />
      {items.map((f, i) => (
        <details key={i} className="px-4 py-3 group">
          <summary className="text-text-primary text-body cursor-pointer list-none flex items-center justify-between gap-2 hover:text-accent transition-colors">
            <span>{f.q}</span>
            <span className="text-text-muted/60 text-xs group-open:rotate-180 transition-transform">▾</span>
          </summary>
          <div className="text-text-muted text-xs leading-relaxed mt-2 pl-0">
            {f.a}
          </div>
        </details>
      ))}
    </div>
  )
}

function SettingsFooter() {
  const year = new Date().getFullYear()
  return (
    <div className="text-center text-text-muted/60 text-xs py-4">
      © {year} command-center
    </div>
  )
}
