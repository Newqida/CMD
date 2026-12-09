import { loadInventory } from '@/lib/inventory'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import NetworkTabs, { type NetworkTab } from './NetworkTabs'

// /network — Flows · Domain · Firewall · VPN.
// Flows replaced the old Overview and Network Map: they duplicated the CT/VM grid and the hardware diagram on /infrastructure.
// Tab data — cc-app collectors (normal.flows / normal.netlinks / slow.security / normal.probes).

export const dynamic = 'force-dynamic'

const TABS: NetworkTab[] = ['map', 'flows', 'domain', 'firewall', 'vpn']

export default async function NetworkPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const searchParams = await props.searchParams
  const t = await getTranslations('pages')
  const inv = loadInventory()
  // old deep links ?tab=overview|map lead to Flows
  const initialTab: NetworkTab = (TABS as string[]).includes(searchParams.tab ?? '') ? (searchParams.tab as NetworkTab) : 'flows'

  return (
    <>
      <PageHeading english={t('network')} hint={t('hint.network')} guide="network" kanji="通信" />
      <NetworkTabs initialTab={initialTab} initialModules={inv.modules ?? {}}
        zerotier={{ ...inv.external.zerotier, networkId: process.env.ZEROTIER_NETWORK_ID }} />
    </>
  )
}
