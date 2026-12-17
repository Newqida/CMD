'use client'

// A dashboard that is not this installation's own: the cards read their entries from here instead of the
// live store. An agent's server page fills it from /api/servers/<id>/platform, in the same shapes, so the
// cards of /platform draw another machine without knowing it (lib/agentDashboard.ts).

import { createContext, useContext, type ReactNode } from 'react'
import type { AggEntry } from './agg'

export interface AggOverride {
  entries: Record<string, AggEntry | undefined>
  loading: boolean
  /** the agent whose dashboard this is: cards that fetch their own history pass it along */
  serverId: string
  /** what the node is called there */
  nodeName: string
  /** may the viewer start and stop guests here */
  mayControl: boolean
}

const Ctx = createContext<AggOverride | null>(null)

export function AggOverrideProvider({ value, children }: { value: AggOverride; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useAggOverride = () => useContext(Ctx)
