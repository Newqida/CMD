import { notFound } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import { SetupStepView } from '../SetupParts'
import { isSetupStep } from '../steps'

export const dynamic = 'force-dynamic'

// /site/<step> — one step of Setup: its state and, for an admin, the form that changes it.
export default async function SetupStepPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params
  if (!isSetupStep(step)) notFound()
  const role = (await getServerSession(authOptions))?.user?.role
  return <SetupStepView step={step} isAdmin={Boolean(role && hasRole(role, 'admin'))} />
}
