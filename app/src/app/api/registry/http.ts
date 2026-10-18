// Shared bits of the registry routes: entity from the URL, errors as JSON.
import { NextResponse } from 'next/server'
import { ENTITIES, type Entity } from '@/lib/registry/fields'
import { RegistryError } from '@/lib/registry/store'
import { logger } from '@/lib/logger'

export function entityOf(v: string): Entity | null {
  return (ENTITIES as readonly string[]).includes(v) ? (v as Entity) : null
}

export function failure(err: unknown): NextResponse {
  if (err instanceof RegistryError) return NextResponse.json({ error: err.message }, { status: err.status })
  logger.error({ err: (err as Error).message }, 'registry request failed')
  return NextResponse.json({ error: 'registry error' }, { status: 500 })
}
