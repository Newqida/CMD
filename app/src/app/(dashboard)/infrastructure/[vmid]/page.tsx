import GuestDetailView from './GuestDetailView'

// /infrastructure/{vmid} — страница гостя. Всё содержимое — клиентский GuestDetailView
// (данные /api/infrastructure/guest/{vmid}, автообновление).
export const dynamic = 'force-dynamic'

export default function GuestPage({ params }: { params: { vmid: string } }) {
  return <GuestDetailView vmid={parseInt(params.vmid, 10)} />
}
