import { prisma } from '@/lib/prisma'
import { notFound } from 'next/navigation'
import EditForm from './EditForm'

export const dynamic = 'force-dynamic'

export default async function EditArticlePage({ params }: { params: { id: string } }) {
  const id = parseInt(params.id)
  if (Number.isNaN(id)) notFound()
  const article = await prisma.article.findUnique({ where: { id } })
  if (!article) notFound()
  return <EditForm article={article} />
}
