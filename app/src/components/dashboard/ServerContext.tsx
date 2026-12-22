'use client'

// The server shown in the Dashboard "Server" section. Servers — normal.servers (site.json → rack);
// the choice is remembered in this browser, by default — the first server of the rack.
// Per-server collectors (ipmi.thermal, slow.power, slow.hostTemps) return { servers: { [device]: … } }.

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { FanControl } from '@/lib/fanControl'
import { useAggEntry, type AggEntryStatus } from '@/lib/useAggEntry'

export interface ServerInfo { device: string; title: string; isHost: boolean; fanControl: boolean; fans?: FanControl }
interface Ctx { servers: ServerInfo[]; current: ServerInfo | null; select: (device: string) => void }

const ServerCtx = createContext<Ctx>({ servers: [], current: null, select: () => {} })
const KEY = 'dash.server'

export function ServerProvider({ children }: { children: ReactNode }) {
  const servers = useAggEntry<ServerInfo[]>('normal.servers').data ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  useEffect(() => { queueMicrotask(() => { try { setChosen(localStorage.getItem(KEY)) } catch { /* no storage — the first server */ } }) }, [])
  const select = (device: string) => {
    setChosen(device)
    try { localStorage.setItem(KEY, device) } catch { /* ignore */ }
  }
  const current = servers.find(s => s.device === chosen) ?? servers[0] ?? null
  return <ServerCtx.Provider value={{ servers, current, select }}>{children}</ServerCtx.Provider>
}

export const useServer = () => useContext(ServerCtx)

/** The current server's part of a per-server store entry; the status (loading, error) — of the whole entry. */
export function useServerEntry<T>(key: string): { status: AggEntryStatus<{ servers: Record<string, T> }>; data: T | null } {
  const status = useAggEntry<{ servers: Record<string, T> }>(key)
  const { current } = useServer()
  const data = current && status.data?.servers ? status.data.servers[current.device] ?? null : null
  return { status, data }
}

/** Server switch for the section header — shown only when the site has more than one server. */
export function ServerPicker() {
  const { servers, current, select } = useServer()
  if (servers.length < 2) return null
  return (
    <div className="flex rounded-md border border-border overflow-hidden text-body">
      {servers.map(s => (
        <button key={s.device} type="button" onClick={() => select(s.device)}
          className={`px-2.5 py-1 transition-colors ${s.device === current?.device ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}>
          {s.title}
        </button>
      ))}
    </div>
  )
}
