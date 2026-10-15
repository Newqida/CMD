import { loadInventory } from '@/lib/inventory'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import NetworkTabs, { type NetworkTab } from './NetworkTabs'

// /network — Flows · Domain · Firewall · VPN.
// Flows (2026-10-11) заменил Overview и Network Map: те дублировали сетку гостей и схему железа на /infrastructure.
// Данные вкладок — коллекторы cc-app (normal.flows / normal.netlinks / slow.security / normal.probes).

export const dynamic = 'force-dynamic'

const TABS: NetworkTab[] = ['flows', 'domain', 'firewall', 'vpn']

export default async function NetworkPage({ searchParams }: { searchParams: { tab?: string } }) {
  const t = await getTranslations('pages')
  const inv = loadInventory()
  // старые deeplink'и ?tab=overview|map ведут на Flows
  const initialTab: NetworkTab = (TABS as string[]).includes(searchParams.tab ?? '') ? (searchParams.tab as NetworkTab) : 'flows'

  return (
    <>
      <PageHeading english={t('network')} hint={t('hint.network')} kanji="通信" />
      <NetworkTabs initialTab={initialTab} zerotier={{ ...inv.external.zerotier, networkId: process.env.ZEROTIER_NETWORK_ID }} />
    </>
  )
}
