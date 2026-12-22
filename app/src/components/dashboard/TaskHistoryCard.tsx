'use client'

// Proxmox task history (the node "Tasks" panel): newest first. Six rows are visible, the rest scroll inside the tile.
// Columns: action (start, stop, backup…), what it was done to, exact time. Status — the dot colour, the error text in the tooltip.
// Data: normal.tasks (collectTasks); CT/VM names — from normal.guests.

import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { ListChecks, Loader2 } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import { useMounted } from '@/lib/useMounted'

interface Task {
  upid: string
  type: string
  id: string
  start: number
  end: number | null
  state: 'running' | 'ok' | 'warning' | 'error'
  status: string
}
interface Guest { vmid: number; name: string; type: 'lxc' | 'qemu' }

// task types with a translated action (dashboard.tasks.types); others are shown as is
const KNOWN = new Set([
  'vzdump', 'vzstart', 'vzstop', 'vzshutdown', 'vzreboot', 'vzcreate', 'vzdestroy', 'vzmigrate',
  'qmstart', 'qmstop', 'qmshutdown', 'qmreboot', 'qmcreate', 'qmdestroy', 'qmigrate', 'qmsnapshot', 'qmrollback', 'vzsnapshot', 'vzrollback',
  'startall', 'stopall', 'aptupdate', 'srvreload', 'srvrestart', 'imgcopy', 'imgdel', 'download', 'zfscreate', 'zfsscrub',
])

const DOT: Record<Exclude<Task['state'], 'running'>, string> = { ok: 'bg-accent', warning: 'bg-yellow-400', error: 'bg-red-400' }

// day and time: the tile is narrow, and the year and the seconds are in the tooltip
const stamp = (sec: number, locale: string) => new Date(sec * 1000).toLocaleString(locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export default function TaskHistoryCard() {
  const t = useTranslations('dashboard.tasks')
  const locale = useLocale()
  // the browser's clock and zone: a server page draws this card on the server too, in its own zone, and the
  // mismatch makes React redraw the whole page (error #418)
  const mounted = useMounted()
  const tasks = useAggEntry<Task[]>('normal.tasks').data
  const guests = useAggEntry<Guest[]>('normal.guests').data ?? []
  const byId = new Map(guests.map(g => [String(g.vmid), g]))

  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-2 min-w-0">
      <span className="text-text-primary flex items-center gap-1.5 text-sm font-medium"><ListChecks size={16} className="ic-compute" />{t('title')}</span>
      {/* 6 rows × 1.25rem visible, the rest — scroll */}
      <div className="max-h-30 overflow-y-auto overflow-x-hidden -mr-2 pr-2">
        {tasks === null && <div className="text-text-muted text-xs">…</div>}
        {tasks?.length === 0 && <div className="text-text-muted text-xs">{t('empty')}</div>}
        <table className="w-full text-xs">
          <tbody>
            {tasks?.map(task => {
              const g = byId.get(task.id)
              const action = KNOWN.has(task.type) ? t(`types.${task.type}`) : task.type
              const target = g ? `${g.type === 'qemu' ? 'VM' : 'CT'} ${task.id} ${g.name}` : task.id || '—'
              const title = task.state === 'warning' || task.state === 'error' ? task.status : undefined
              return (
                <tr key={task.upid} title={title} className="h-5">
                  <td className="w-3 pr-1.5 align-middle">
                    {task.state === 'running' ? <Loader2 size={12} className="animate-spin text-secondary" /> : <span className={`block w-1.5 h-1.5 rounded-full ${DOT[task.state]}`} />}
                  </td>
                  <td className="pr-3 text-text-primary whitespace-nowrap">{action}</td>
                  <td className="pr-3 text-text-muted truncate max-w-0 w-full text-xs">
                    {g ? <Link href={`/infrastructure/${task.id}`} className="hover:text-accent">{target}</Link> : target}
                  </td>
                  <td className="text-text-muted font-mono whitespace-nowrap text-right text-xs" title={mounted ? new Date(task.start * 1000).toLocaleString(locale) : undefined}>{task.state === 'running' ? t('running') : mounted ? stamp(task.start, locale) : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
