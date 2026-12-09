// A module that is off must not answer, not even to an admin: hiding a page is not the same as switching
// a feature off. Every route of a module's API starts with this check.
import { NextResponse } from 'next/server'
import { moduleOn } from '@/lib/inventory'
import type { ModuleName } from '@/lib/modules'

export function moduleOff(name: ModuleName): NextResponse | null {
  return moduleOn(name) ? null : NextResponse.json({ error: `module ${name} is off on this site` }, { status: 404 })
}
