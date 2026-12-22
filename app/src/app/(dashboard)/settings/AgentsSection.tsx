'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { agentState, certState, dialledHub, when, QUIET_HOURS, type AgentRow, type AgentState } from './agents'
import Link from 'next/link'

// Settings → Agents, the first card: the servers that report to the hub by themselves.
// Read-only plus one action — revoke, which refuses the server's token from now on.
// The hub never calls a server: an update asked for here is heard by the agent with its next report (lib/agentUpdate.ts).
// An agent too old to listen gets the command instead.

const TONE: Record<AgentState, string> = {
  ok: 'bg-green-500',
  quiet: 'bg-yellow-400',
  revoked: 'bg-text-muted',
}

/**
 * A certificate that is running out or has run out (platform/protocols.md, «Взаимный TLS»). One that is fine — or a
 * server that has none by design — is not worth a line.
 */
function CertLine({ agent, t }: { agent: AgentRow; t: (k: string, v?: Record<string, string | number>) => string }) {
  const state = certState(agent)
  if (state !== 'soon' && state !== 'expired') return null
  const until = when(agent.certNotAfter ?? null) ?? '—'
  return (
    <div className={`${state === 'soon' ? 'text-yellow-500' : 'text-red-500'} text-xs`} title={t('certHint')}>
      {t(state === 'soon' ? 'certSoonX' : 'certExpiredX', { d: until })}
    </div>
  )
}

/**
 * Another server says it is the same iron (lib/agentIdentity.ts).
 * The line is shown rather than acted upon — a badly cloned virtual machine can carry its template's
 * UUID, and a hub that merged two servers on a match would let one take over the other's history.
 */
function TwinLine({ agent, t }: { agent: AgentRow; t: (k: string, v?: Record<string, string | number>) => string }) {
  if (!agent.twin) return null
  return <div className="text-yellow-500 text-xs" title={t('twinHint')}>{t('twinX', { h: agent.twin })}</div>
}

/** The command that updates servers, with a button to copy it. */
function Command({ cmd, t }: { cmd: string; t: (k: string) => string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="select-all font-mono text-text-primary bg-background border border-border rounded-sm px-2 py-1 break-all">{cmd}</code>
      {/* a browser gives the clipboard only to https; over http one click selects the whole line instead */}
      {window.isSecureContext && (
        <button type="button" className="text-text-muted hover:text-accent"
          onClick={() => { void navigator.clipboard.writeText(cmd).then(() => setCopied(true)) }}>
          {copied ? t('copied') : t('copy')}
        </button>
      )}
    </div>
  )
}

// The same on every server: it knows its hub by itself, through the tunnel or not. An agent from before 0.2.0 has
// no such command yet and gets the installer from the hub once.
const UPDATE = '/usr/local/bin/cmd-agent-update'
const hasUpdater = (a: AgentRow) => !/^0\.[01]\./.test(a.version ?? '')

/** Servers running an older agent than this hub has: a button for those that listen, the command for the others. */
function Behind({ agents, hubUrl, busy, onUpdate, t }: { agents: AgentRow[]; hubUrl: string; busy: boolean; onUpdate: (list: AgentRow[]) => void; t: (k: string, v?: Record<string, string | number>) => string }) {
  const behind = agents.filter((a) => a.behind)
  if (behind.length === 0) return null
  const names = (list: AgentRow[]) => list.map((a) => a.name?.trim() || a.hostname).join(', ')
  const other = behind.filter((a) => /windows|macos|darwin/i.test(a.os ?? ''))
  const able = behind.filter((a) => a.listens)
  const waiting = able.filter((a) => a.update === 'asked' || a.update === 'slow'), idle = able.filter((a) => !waiting.includes(a))
  const linux = behind.filter((a) => !other.includes(a) && (!a.listens || a.update === 'slow'))
  const groups = [
    { list: linux.filter(hasUpdater), cmd: UPDATE },
    { list: linux.filter((a) => !hasUpdater(a)), cmd: `curl -fsSL ${dialledHub(hubUrl, window.location.origin)}/install | sh -s -- --update` },
  ].filter((g) => g.list.length > 0)
  return (
    <div role="status" className="px-4 py-3 space-y-2 text-xs bg-amber-400/5">
      {idle.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-text-primary">{t('behindX', { names: names(idle) })}</p>
          <button type="button" disabled={busy} onClick={() => onUpdate(idle)} className="rounded-md bg-accent/15 px-3 py-1.5 text-accent hover:bg-accent/25 disabled:opacity-50">{idle.length > 1 ? t('updateAll', { n: idle.length }) : t('updateNow')}</button>
        </div>
      )}
      {waiting.length > 0 && <p className="text-text-muted">{t('updatingX', { names: names(waiting) })}</p>}
      {groups.map((g) => (
        <div key={g.cmd} className="space-y-2">
          <p className="text-text-primary">{t(g.list.every((a) => a.listens) ? 'updateSlow' : 'behindOnce', { names: names(g.list) })}</p>
          <Command cmd={g.cmd} t={t} />
        </div>
      ))}
      {other.length > 0 && <p className="text-text-primary">{t('behindOther', { names: names(other) })}</p>}
    </div>
  )
}

export default function AgentsSection({ hubUrl }: { hubUrl: string }) {
  const t = useTranslations('agents')
  const tu = useTranslations('ui')
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [asking, setAsking] = useState(false)
  async function askUpdate(list: AgentRow[]) {
    setAsking(true); setError(null)
    try {
      const r = await fetch('/api/agents/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: list.map((a) => a.id) }) })
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`)
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setAsking(false) }
  }
  // while an update is on its way the list is read again by itself, so the new version shows up without a reload
  const underWay = agents.some((a) => a.behind && a.update === 'asked')
  useEffect(() => {
    if (!underWay) return
    const again = setInterval(() => { void fetch('/api/agents', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setAgents(j.agents ?? []) }).catch(() => {}) }, 10_000)
    return () => clearInterval(again)
  }, [underWay])

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const r = await fetch('/api/agents', { cache: 'no-store' })
      if (!r.ok) throw new Error(`agents ${r.status}`)
      const j = await r.json()
      setAgents(j.agents ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    queueMicrotask(() => { void refresh() })
  }, [])

  async function revoke(a: AgentRow) {
    if (!confirm(t('revokeConfirm', { host: a.hostname }))) return
    const r = await fetch(`/api/agents/${a.id}`, { method: 'DELETE' })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(tu('errorX', { e: String(j.error ?? r.status) }))
      return
    }
    await refresh()
  }

  return (
    <div className="bg-surface border border-border rounded-xl divide-y divide-border">
      <div className="px-4 py-3 flex items-center justify-between">
        <h2 className="text-text-primary text-sm font-medium">{t('listTitle')}</h2>
        <button onClick={() => void refresh()} className="text-xs text-text-muted hover:text-text-primary">
          {tu('refresh')}
        </button>
      </div>

      {loading && <div className="px-4 py-3 text-text-muted text-xs">{tu('loading')}</div>}
      {error && <div className="px-4 py-3 text-red-500 text-body">{tu('errorX', { e: error })}</div>}

      {!loading && !error && agents.length === 0 && (
        <div className="px-4 py-3 text-text-muted text-xs">{t('noAgents')}</div>
      )}

      {!loading && !error && <Behind hubUrl={hubUrl} agents={agents} busy={asking} onUpdate={(l) => void askUpdate(l)} t={t} />}

      {!loading && !error && agents.length > 0 && (
        <div className="px-4 py-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-xs">
                <th className="text-left py-2 pr-4">{t('hostname')}</th>
                <th className="text-left py-2 pr-4">{t('state')}</th>
                <th className="text-left py-2 pr-4">{t('version')}</th>
                <th className="text-left py-2 pr-4">{t('site')}</th>
                <th className="text-left py-2 pr-4">{t('lastSeen')}</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {agents.map((a) => {
                const state = agentState(a)
                return (
                  <tr key={a.id}>
                    <td className="py-2 pr-4 text-text-primary align-top">
                      <Link href={`/servers/${a.id}`} className="hover:text-accent">
                        {a.name?.trim() || a.hostname}
                      </Link>
                      {a.name?.trim() && <div className="text-text-muted text-xs font-mono">{a.hostname}</div>}
                      {/* how this host got here: it reports itself, it reports others, or something reports it */}
                      {a.isCollector && <div className="text-text-muted text-xs">{t('isCollector')}</div>}
                      {a.collector && (
                        <div className="text-text-muted text-xs">
                          {t('collectedByX', { by: a.collector.name?.trim() || a.collector.hostname })}
                        </div>
                      )}
                      <CertLine agent={a} t={t} />
                      <TwinLine agent={a} t={t} />
                      {/* Where this server is, as far as an address can say it. On the private link that is the
                          address the hub itself issued, and lastIp is not shown at all: the tunnel container
                          masquerades, so every peer would read as the same address on the hub's own network —
                          true, useless, and mistaken for the server's address by everyone who saw it. */}
                      {a.vpnPeer ? (
                        <div className="text-text-muted text-xs" title={t('viaTunnelHint')}>
                          <span className="font-mono">{a.vpnPeer.address}</span> · {t('viaTunnel')}
                        </div>
                      ) : a.lastIp ? (
                        <div className="text-text-muted text-xs font-mono" title={t('ipHint')}>{a.lastIp}</div>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 align-top">
                      <span className="flex items-center gap-1.5 whitespace-nowrap" title={state === 'quiet' ? t('quietHint', { h: QUIET_HOURS }) : undefined}>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${TONE[state]}`} />
                        <span className={state === 'ok' ? 'text-text-primary' : 'text-text-muted'}>
                          {state === 'ok' ? t('stateOk') : state === 'quiet' ? t('stateQuiet') : t('stateRevoked')}
                        </span>
                      </span>
                      {state === 'revoked' && a.revokedBy && (
                        <div className="text-text-muted text-xs mt-0.5">{t('revokedByX', { by: a.revokedBy })}</div>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-text-muted text-xs align-top">
                      {a.version ?? '—'}
                      {a.behind && (a.update === 'asked' ? <div className="text-accent">{t('updating')}</div>
                        : a.listens ? <button type="button" disabled={asking} onClick={() => void askUpdate([a])} className="block text-accent hover:underline disabled:opacity-50">{t('updateNow')}</button>
                          : <div className="text-amber-400">{t('behind')}</div>)}
                      {a.os && <div>{a.os}</div>}
                    </td>
                    <td className="py-2 pr-4 text-text-muted text-xs align-top">{a.site ?? '—'}</td>
                    <td className="py-2 pr-4 text-text-muted text-xs align-top">
                      <span title={`${t('enrolled')}: ${when(a.enrolledAt)}`}>{when(a.lastSeenAt) ?? t('never')}</span>
                    </td>
                    <td className="py-2 text-right align-top">
                      {!a.revokedAt && !a.collectorId && (
                        <button onClick={() => void revoke(a)} className="text-body text-red-500 hover:text-red-400">
                          {t('revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
