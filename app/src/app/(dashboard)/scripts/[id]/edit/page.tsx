import { prisma } from '@/lib/prisma'
import { notFound } from 'next/navigation'
import EditForm from './EditForm'

export const dynamic = 'force-dynamic'

export default async function EditScriptPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params
  const id = parseInt(params.id)
  if (Number.isNaN(id)) notFound()
  const script = await prisma.script.findUnique({ where: { id } })
  if (!script) notFound()
  return <EditForm script={script} />
}
