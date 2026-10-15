'use client'

import { useInventory, useModules } from '@/hooks/useInventory'
import { useState, useCallback, type ComponentType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Waypoints, Globe, Flame, Shield, type LucideProps } from 'lucide-react'
import FlowsTab from './tabs/FlowsTab'
import DomainTab from './tabs/DomainTab'
import VpnTab from './tabs/VpnTab'
import FirewallView from '../firewall/FirewallView'

// /network: Flows (потоки через шлюз + безопасность; заменил Overview и Map 2026-10-11) · Domain · Firewall · VPN.
export type NetworkTab = 'flows' | 'domain' | 'firewall' | 'vpn'

interface Zerotier {
  network: string
  role?:   string
  networkId?: string
  members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[]
}

const TABS: { id: NetworkTab; icon: ComponentType<LucideProps> }[] = [
  { id: 'flows',    icon: Waypoints },
  { id: 'domain',   icon: Globe     },
  { id: 'firewall', icon: Flame     },
  { id: 'vpn',      icon: Shield    },
]

export default function NetworkTabs({ initialTab, zerotier }: { initialTab: NetworkTab; zerotier: Zerotier }) {
  const t = useTranslations('network.tabs')
  const mod = useModules()
  const inv = useInventory()
  // вкладка есть, только если на площадке есть её источник данных (site.json → modules)
  const visible = TABS.filter(x =>
    x.id === 'flows' ? mod('flows') || mod('gateway') || mod('security')
      : x.id === 'domain' ? mod('cloudflare')
        : x.id === 'vpn' ? mod('zerotier')
          : !inv || !!inv.gateway.sshHost)
  const [picked, setTab] = useState<NetworkTab>(initialTab)
  const tab = visible.some(x => x.id === picked) ? picked : (visible[0]?.id ?? 'flows')
  const router = useRouter()
  const params = useSearchParams()

  const switchTo = useCallback((next: NetworkTab) => {
    setTab(next)
    // Sync query — deeplink возможен, но не перезагружаем страницу.
    const qs = new URLSearchParams(params?.toString())
    qs.set('tab', next)
    router.replace(`/network?${qs.toString()}`, { scroll: false })
  }, [router, params])

  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-white/10">
        {visible.map(x => {
          const Icon = x.icon
          const active = tab === x.id
          return (
            <button
              key={x.id}
              onClick={() => switchTo(x.id)}
              className={`px-4 py-2 text-sm flex items-center gap-2 border-b-2 -mb-px transition-colors ${
                active
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <Icon size={14} />
              {t(x.id)}
            </button>
          )
        })}
      </div>

      {tab === 'flows'    && <FlowsTab />}
      {tab === 'domain'   && <DomainTab />}
      {tab === 'firewall' && <FirewallView />}
      {tab === 'vpn'      && <VpnTab zerotier={zerotier} />}
    </div>
  )
}
