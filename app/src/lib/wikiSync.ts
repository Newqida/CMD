// Auto-generate/update wiki article from latest snapshot.
//
// Triggered from POST /api/sync/snapshot after a successful write. Idempotent:
// findFirst by title → update, otherwise create. Category='Auto-generated',
// tags 'auto-generated' + 'infrastructure' — the UI tells them apart from hand-written ones.
//
// A full render mode "show everything in the snapshot", no selective logic —
// easier to maintain, and /inventory already exists for interactive drill-down.

import { prisma } from '@/lib/prisma'

interface Snapshot {
  capturedAt?: string
  host?: {
    hostname?: string
    kernel?:   string
    uptimeSec?: number
    cpu?:      { model?: string; cores?: number }
    memory?:   { totalKb?: number; availKb?: number }
    loadavg?:  number[]
    os?:       { id?: string; version?: string }
  }
  proxmox?: {
    vms?: Array<{ vmid: number; name?: string; type?: string; status?: string; cpu?: number; mem?: number; disk?: number }>
  }
  storage?: {
    zfs?: Array<{ name: string; size?: string; used?: string; health?: string }>
  }
  docker?: {
    containers?: Array<{ name: string; image?: string; status?: string }>
  }
  network?: unknown
}

function formatUptime(sec?: number): string {
  if (!sec) return '?'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return `${d}d ${h}h ${m}m`
}

function formatKb(kb?: number): string {
  if (!kb) return '?'
  const gb = kb / 1024 / 1024
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(kb / 1024).toFixed(1)} MB`
}

export function renderSnapshotMarkdown(snap: Snapshot): string {
  const h  = snap.host ?? {}
  const px = snap.proxmox ?? {}
  const st = snap.storage ?? {}
  const dk = snap.docker ?? {}

  const lines: string[] = []
  lines.push(`# Infrastructure snapshot — ${h.hostname ?? 'unknown'}`)
  lines.push('')
  lines.push(`_Auto-generated from cmd-sync. Captured: **${snap.capturedAt ?? '?'}**._`)
  lines.push('')

  lines.push('## Host')
  lines.push('')
  lines.push('| | |')
  lines.push('|---|---|')
  lines.push(`| Hostname | \`${h.hostname ?? '?'}\` |`)
  lines.push(`| OS | ${h.os?.id ?? '?'} ${h.os?.version ?? ''} |`)
  lines.push(`| Kernel | \`${h.kernel ?? '?'}\` |`)
  lines.push(`| CPU | ${h.cpu?.model ?? '?'} · ${h.cpu?.cores ?? '?'} cores |`)
  lines.push(`| Memory | ${formatKb(h.memory?.availKb)} avail / ${formatKb(h.memory?.totalKb)} total |`)
  lines.push(`| Uptime | ${formatUptime(h.uptimeSec)} |`)
  lines.push(`| Load avg | ${(h.loadavg ?? []).slice(0, 3).join(' / ') || '?'} |`)
  lines.push('')

  if (Array.isArray(px.vms) && px.vms.length > 0) {
    lines.push('## Proxmox VMs & CTs')
    lines.push('')
    lines.push('| VMID | Name | Type | Status |')
    lines.push('|-----:|------|------|--------|')
    for (const v of [...px.vms].sort((a, b) => a.vmid - b.vmid)) {
      const status = v.status === 'running' ? '🟢 running' : v.status === 'stopped' ? '⚪ stopped' : v.status ?? '?'
      lines.push(`| ${v.vmid} | ${v.name ?? '?'} | ${v.type ?? '?'} | ${status} |`)
    }
    lines.push('')
  }

  if (Array.isArray(st.zfs) && st.zfs.length > 0) {
    lines.push('## ZFS pools')
    lines.push('')
    lines.push('| Pool | Size | Used | Health |')
    lines.push('|------|-----:|-----:|--------|')
    for (const p of st.zfs) {
      lines.push(`| \`${p.name}\` | ${p.size ?? '?'} | ${p.used ?? '?'} | ${p.health ?? '?'} |`)
    }
    lines.push('')
  }

  if (Array.isArray(dk.containers) && dk.containers.length > 0) {
    lines.push('## Docker containers')
    lines.push('')
    lines.push('| Name | Image | Status |')
    lines.push('|------|-------|--------|')
    for (const c of dk.containers.slice(0, 30)) {
      lines.push(`| \`${c.name}\` | \`${c.image ?? '?'}\` | ${c.status ?? '?'} |`)
    }
    lines.push('')
  }

  lines.push('---')
  lines.push('')
  lines.push('_This article is regenerated automatically on every hourly cmd-sync tick. Manual edits will be overwritten._')

  return lines.join('\n')
}

// Upsert by title (not by slug — Article has no unique constraint).
// Race-safe: findFirst → update or create inside one transaction.
export async function upsertInfraArticle(snap: Snapshot): Promise<{ id: number, action: 'create' | 'update' }> {
  const hostname = snap.host?.hostname || 'unknown'
  const title    = `Infrastructure snapshot — ${hostname}`
  const content  = renderSnapshotMarkdown(snap)
  const tags     = ['auto-generated', 'infrastructure']
  const category = 'Auto-generated'

  return await prisma.$transaction(async (tx) => {
    const existing = await tx.article.findFirst({ where: { title } })
    if (existing) {
      await tx.article.update({
        where: { id: existing.id },
        data:  { content, category, tags },
      })
      return { id: existing.id, action: 'update' as const }
    }
    const created = await tx.article.create({
      data: { title, content, category, tags },
    })
    return { id: created.id, action: 'create' as const }
  })
}
