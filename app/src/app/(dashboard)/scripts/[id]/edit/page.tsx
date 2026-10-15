import { prisma } from '@/lib/prisma'
import { notFound } from 'next/navigation'
import EditForm from './EditForm'

export const dynamic = 'force-dynamic'

export default async function EditScriptPage({ params }: { params: { id: string } }) {
  const id = parseInt(params.id)
  if (Number.isNaN(id)) notFound()
  const script = await prisma.script.findUnique({ where: { id } })
  if (!script) notFound()
  return <EditForm script={script} />
}
