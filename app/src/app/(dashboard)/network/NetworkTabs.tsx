'use client'

import { useInventory, useModules } from '@/hooks/useInventory'
import { useState, useCallback, type ComponentType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Waypoints, Share2, Globe, Flame, Shield, type LucideProps } from 'lucide-react'
import FlowsTab from './tabs/FlowsTab'
import DomainTab from './tabs/DomainTab'
import VpnTab from './tabs/VpnTab'
import MapTab from './tabs/MapTab'
import FirewallView from '../firewall/FirewallView'

// /network: Flows (flows through the gateway + security) · Domain · Firewall · VPN.
export type NetworkTab = 'map' | 'flows' | 'domain' | 'firewall' | 'vpn'

interface Zerotier {
  network: string
  role?:   string
  networkId?: string
  members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[]
}

const TABS: { id: NetworkTab; icon: ComponentType<LucideProps> }[] = [
  { id: 'map',      icon: Share2    },
  { id: 'flows',    icon: Waypoints },
  { id: 'domain',   icon: Globe     },
  { id: 'firewall', icon: Flame     },
  { id: 'vpn',      icon: Shield    },
]

export default function NetworkTabs({ initialTab, zerotier, initialModules }: {
  initialTab: NetworkTab
  zerotier: Zerotier
  /** site.json → modules as the server read them, so a tab of a module that is off never flashes by */
  initialModules: Record<string, boolean>
}) {
  const t = useTranslations('network.tabs')
  const mod = useModules(initialModules)
  const inv = useInventory()
  // a tab is shown only if the site has its data source (site.json → modules)
  const visible = TABS.filter(x =>
    x.id === 'map' ? true
      : x.id === 'flows' ? mod('flows') || mod('gateway') || mod('security')
      : x.id === 'domain' ? mod('cloudflare')
        : x.id === 'vpn' ? mod('zerotier')
            : x.id === 'firewall' ? mod('firewall') && (!inv || !!inv.gateway.sshHost)
              : !inv || !!inv.gateway.sshHost)
  const [picked, setTab] = useState<NetworkTab>(initialTab)
  const tab = visible.some(x => x.id === picked) ? picked : (visible[0]?.id ?? 'flows')
  const router = useRouter()
  const params = useSearchParams()

  const switchTo = useCallback((next: NetworkTab) => {
    setTab(next)
    // Sync the query — deep links work, but the page is not reloaded.
    const qs = new URLSearchParams(params?.toString())
    qs.set('tab', next)
    router.replace(`/network?${qs.toString()}`, { scroll: false })
  }, [router, params])

  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-hover/10 overflow-x-auto [scrollbar-width:none]">
        {visible.map(x => {
          const Icon = x.icon
          const active = tab === x.id
          return (
            <button
              key={x.id}
              onClick={() => switchTo(x.id)}
              className={`px-4 py-2 text-body flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                active
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-text-muted hover:text-text-primary'
              }`}
            >
              <Icon size={14} />
              {t(x.id)}
            </button>
          )
        })}
      </div>

      {tab === 'map'      && <MapTab />}
      {tab === 'flows'    && <FlowsTab />}
      {tab === 'domain'   && <DomainTab />}
      {tab === 'firewall' && <FirewallView />}
      {tab === 'vpn'      && <VpnTab zerotier={zerotier} />}
    </div>
  )
}
