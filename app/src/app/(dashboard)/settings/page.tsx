import SitesSection from './SitesSection'
import { listClients } from '@/lib/clients'
import AccessGrantsSection from './AccessGrantsSection'
import { accessOf, canSeeSite } from '@/lib/access'
import { listSites } from '@/lib/sites'
import { listConnections } from '@/lib/connections'
import BackupSection from './BackupSection'
import HttpsSection from './HttpsSection'
import { webTlsStatus } from '@/lib/webTls'
import { agentHubUrl, httpsPort, siteHost } from '@/lib/hubUrl'
import HostShutdownSection from './HostShutdownSection'
import UsersSection from './UsersSection'
import AgentsSection from './AgentsSection'
import EnrolTokensSection from './EnrolTokensSection'
import NotificationsSection from './NotificationsSection'
import AccountSection from './AccountSection'
import SettingsTabs from './SettingsTabs'
import { TABS, type SettingsTab } from './tabs'
import ThemeToggle from '@/components/ThemeToggle'
import PaletteSelector from '@/components/PaletteSelector'
import PresetSelector from '@/components/PresetSelector'
import SettingToggle from '@/components/SettingToggle'
import PageHeading from '@/components/layout/PageHeading'
import InfoHint from '@/components/InfoHint'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getTranslations } from 'next-intl/server'
import { isNotificationsEnabled } from '@/lib/appSettings'
import { hostShutdownEnabled } from '@/lib/ssh'
import { redirect } from 'next/navigation'
import { MODULES, moduleOn, loadInventory } from '@/lib/inventory'
import { CMD_VERSION } from '@/lib/version'

// Settings: Account (everyone) · Appearance (everyone) · Access, Agents, Modules, System (admin).
export const dynamic = 'force-dynamic'

function normalizeTab(raw: string | undefined, isAdmin: boolean): SettingsTab {
  const tab = TABS.find(x => x.id === raw)
  if (!tab || (tab.adminOnly && !isAdmin)) return 'account'
  return tab.id
}

export default async function SettingsPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const searchParams = await props.searchParams
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const isAdmin = session.user.role === 'admin'
  const tab = normalizeTab(searchParams.tab, isAdmin)
  const t = await getTranslations('settings')

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      <PageHeading flush english={t('title')} kanji="設定" />
      <SettingsTabs current={tab} isAdmin={isAdmin} />
      {tab === 'account' && <AccountTab id={session.user.id} />}
      {tab === 'appearance' && <AppearanceTab t={t} />}
      {tab === 'access' && <AccessTab t={t} />}
      {tab === 'sites' && <SitesTab />}
      {tab === 'agents' && <AgentsTab />}
      {tab === 'modules' && <ModulesTab t={t} />}
      {tab === 'system' && <SystemTab t={t} />}
    </div>
  )
}

type T = Awaited<ReturnType<typeof getTranslations<'settings'>>>

async function AccountTab({ id }: { id: string }) {
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true, name: true, email: true, role: true, createdAt: true, lastLoginAt: true } })
  if (!u) redirect('/login')
  return <AccountSection me={{ ...u, createdAt: u.createdAt.toISOString(), lastLoginAt: u.lastLoginAt?.toISOString() ?? null }} />
}

function AppearanceTab({ t }: { t: T }) {
  return (
    <Card title={t('sections.appearance')}>
      <Row title={t('appearance.preset')} hint={t('appearance.presetHint')} stack><PresetSelector /></Row>
      <Row title={t('appearance.themeMode')} hint={t('appearance.themeModeHint')}><ThemeToggle /></Row>
      <Row title={t('appearance.palette')} hint={t('appearance.paletteHint')} stack><PaletteSelector /></Row>
    </Card>
  )
}

function AccessTab({ t }: { t: T }) {
  return (
    <div className="space-y-4">
      <UsersSection />
      <GrantsSection />
      <Card title={t('sections.risky')}>
        <Row title={t('demoMode.label')} hint={t('demoMode.hint')}>
          <SettingToggle endpoint="/api/settings/demo-mode" labelKey="toggleDemo" onClass="bg-yellow-500/70" />
        </Row>
      </Card>
    </div>
  )
}

// Agents: the servers that report by themselves, and the invitations for the ones that have not joined yet.
async function AgentsTab() {
  const ta = await getTranslations('agents')
  return (
    <div className="space-y-4">
      <p className="text-text-muted text-xs px-1">{ta('intro')}</p>
      <AgentsSection hubUrl={agentHubUrl()} />
      <EnrolTokensSection hubUrl={agentHubUrl()} />
    </div>
  )
}

async function ModulesTab({ t }: { t: T }) {
  const notifEnabled = await isNotificationsEnabled()
  // what the site itself has on: site.json → modules, edited on the Site page. Shown here because this is
  // where people come looking for it, and because a feature that is off is not a feature that is broken.
  const site = loadInventory()
  const on = MODULES.filter((m) => moduleOn(m, site))
  const off = MODULES.filter((m) => !moduleOn(m, site))
  return (
    <div className="space-y-4">
      <Card title={t('sections.modules')}>
        <Row title={t('siteModules.on')} hint={t('siteModules.hint')}>
          <Mono>{on.join(', ') || '—'}</Mono>
        </Row>
        <Row title={t('siteModules.off')}>
          <Mono>{off.join(', ') || '—'}</Mono>
        </Row>
        <Row title={t('notifications.toggleLabel')} hint={t('notifications.hint')}>
          <SettingToggle endpoint="/api/settings/notifications-enabled" labelKey="toggleNotif" refresh />
        </Row>
        <Row title={t('mapAlways.toggleLabel')} hint={t('mapAlways.hint')}>
          <SettingToggle endpoint="/api/settings/map-always" labelKey="toggleMap" refresh />
        </Row>
        <Row title={t('terminalAccess.toggleLabel')} hint={t('terminalAccess.hint')}>
          <SettingToggle endpoint="/api/settings/terminal-access" labelKey="toggleTerminal" onClass="bg-yellow-500/70" refresh />
        </Row>
      </Card>
      {notifEnabled && <NotificationsSection />}
    </div>
  )
}

function SystemTab({ t }: { t: T }) {
  return (
    <div className="space-y-4">
      <Card title="CMD">
        <Row title={t('system.version')} hint={t('system.versionHint')}><Mono>{CMD_VERSION}</Mono></Row>
      </Card>
      <HttpsTab />
      <Card title="Proxmox">
        <Row title={t('system.host')}><Mono>{process.env.PROXMOX_HOST ?? '—'}:{process.env.PROXMOX_PORT ?? '8006'}</Mono></Row>
        <Row title={t('system.node')}><Mono>{process.env.PROXMOX_NODE ?? '—'}</Mono></Row>
        <Row title={t('system.token')}><Mono>{process.env.PROXMOX_TOKEN_ID ?? '—'}</Mono></Row>
        <Row title={t('system.address')}><Mono>{process.env.NEXTAUTH_URL ?? '—'}</Mono></Row>
      </Card>
      <BackupSection />
      {hostShutdownEnabled() && <HostShutdownSection />}
    </div>
  )
}

// The hub's HTTPS belongs to the whole installation: an admin limited to some sites sees it and changes nothing
async function HttpsTab() {
  const session = await getServerSession(authOptions)
  const access = await accessOf(session?.user?.id ?? '')
  return <HttpsSection initial={await webTlsStatus()} host={siteHost()} port={httpsPort()} canEdit={access.unrestricted} />
}

// A settings card. It does not fold: a setting you cannot see is a setting you do not know you have, and
// the whole page is short enough to read at once. (It used to be a <details> that a click on the title
// closed — which hid Appearance, Modules and System behind a line of text for no gain.)
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="settings-card bg-surface border border-border rounded-xl">
      <h2 className="px-4 pt-3 pb-1 text-text-primary text-sm font-medium">{title}</h2>
      <div className="divide-y divide-border/60">{children}</div>
    </section>
  )
}

// A setting row: the name with an InfoHint on the left, the control on the right (below it on a phone or when `stack`)
function Row({ title, hint, stack, children }: { title: string; hint?: string; stack?: boolean; children: React.ReactNode }) {
  return (
    <div className={`px-4 py-3 flex gap-3 ${stack ? 'flex-col' : 'flex-col sm:flex-row sm:items-center sm:justify-between'}`}>
      <p className="text-text-primary text-body flex items-center gap-1.5">{title}{hint && <InfoHint text={hint} />}</p>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-xs text-text-muted break-all">{children}</span>
}

// Sites and their connections, loaded here so the tab paints complete
async function SitesTab() {
  const session = await getServerSession(authOptions)
  const access = await accessOf(session?.user?.id ?? '')
  const [allSites, allConnections, clients] = await Promise.all([
    listSites(),
    listConnections(),
    // a client spans sites, so only an admin with no limits of their own is shown who the sites belong to
    access.unrestricted ? listClients() : Promise.resolve([]),
  ])
  // an admin limited to some sites runs those and does not see the rest
  const sites = allSites.filter((s) => canSeeSite(access, s.id))
  const connections = allConnections.filter((c) => canSeeSite(access, c.siteId))
  return (
    <SitesSection initialSites={sites} initialConnections={connections} initialClients={clients}
      canAddSite={access.unrestricted} />
  )
}

// Who may see and do what, beyond their role — loaded on the server so the section paints complete
async function GrantsSection() {
  // only an admin with no limits of their own may hand out access, so nobody else is shown the screen
  const session = await getServerSession(authOptions)
  const access = await accessOf(session?.user?.id ?? '')
  if (!access.unrestricted) return null
  const [users, sites, devices, grants] = await Promise.all([
    prisma.user.findMany({ orderBy: { username: 'asc' }, select: { id: true, username: true, role: true } }),
    prisma.site.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.device.findMany({
      where: { status: { not: 'decommissioned' } },
      orderBy: { slug: 'asc' },
      select: { id: true, slug: true, name: true, siteId: true },
    }),
    prisma.userAccess.findMany({
      orderBy: [{ userId: 'asc' }, { id: 'asc' }],
      select: { id: true, userId: true, siteId: true, deviceId: true, control: true },
    }),
  ])
  return (
    <AccessGrantsSection
      users={users}
      sites={sites}
      devices={devices.map((d) => ({ id: d.id, name: d.name?.trim() || d.slug, siteId: d.siteId }))}
      initialGrants={grants}
    />
  )
}
