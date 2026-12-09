// Navigation items — shared by the side menu (Sidebar) and the top menu (TopNav).
// also — other sections opened as tabs inside the item (the item is highlighted on them too).
import {
  LayoutDashboard, Server, GitBranch, Camera, Network, BellRing, Archive, SquareTerminal,
  Terminal as TerminalIcon, BookOpen, MapPinned, Settings, type LucideIcon,
} from 'lucide-react'

// module — the item is in the menu only while the site has that module on
export interface NavItem { key: string; href: string; icon: LucideIcon; also?: string[]; module?: string }

export const NAVIGATION: NavItem[] = [
  { key: 'dashboard',      href: '/',               icon: LayoutDashboard },
  { key: 'infrastructure', href: '/infrastructure', icon: Server },
  { key: 'architecture',   href: '/architecture',   icon: GitBranch },
  { key: 'inventory',      href: '/inventory',      icon: Camera },
  { key: 'network',        href: '/network',        icon: Network },
  { key: 'events',         href: '/alerts',         icon: BellRing, also: ['/metrics', '/logs'] },
  { key: 'backups',        href: '/backups',        icon: Archive },
  { key: 'terminal',       href: '/terminal',       icon: SquareTerminal, module: 'terminal' },
  { key: 'scripts',        href: '/scripts',        icon: TerminalIcon, module: 'scripts' },
  { key: 'knowledge',      href: '/wiki',           icon: BookOpen, also: ['/docs'] },
  { key: 'site',           href: '/site',           icon: MapPinned },
  { key: 'settings',       href: '/settings',       icon: Settings },
]

const under = (path: string, href: string) => path === href || (href !== '/' && path.startsWith(`${href}/`))
/** The menu of this site: a module that is off takes its item away. There is no "Servers" item — a server is
 *  reached from the map on the Dashboard or from Inventory, which is where the full list lives. */
export function navItems(moduleOn: (m: string) => boolean, _platform?: boolean): NavItem[] {
  return NAVIGATION.filter((item) => !item.module || moduleOn(item.module))
}

export const isNavActive = (item: NavItem, path: string) => under(path, item.href) || (item.also ?? []).some((h) => under(path, h))

// Tabs of the Events section (alerts, metrics, logs) — the same on every page of the section.
export const EVENTS_TABS = [
  { key: 'alerts', href: '/alerts' },
  { key: 'metrics', href: '/metrics' },
  { key: 'logs', href: '/logs' },
] as const
