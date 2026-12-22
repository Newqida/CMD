// What used to hide behind the "i" icons of the pages: short explanations, all in one section of the guide («What the
// figures and the pages mean»). The words stay where the pages keep theirs (messages/*.json), so they are translated once.
import type { GuideNode } from './types'

/** [name of the thing, its explanation] — keys of messages/*.json */
type Entry = [string, string]
export const HINTS: { id: string; entries: Entry[] }[] = [
  { id: 'iron', entries: [
    ['dashboard.temperature.title', 'ui.hint.temp'], ['dashboard.fans.title', 'ui.hint.fans'], ['dashboard.power.title', 'ui.hint.power'],
    ['dashboard.disks.title', 'dashboard.disks.legend'], ['ui.dash.diskTemp', 'ui.hint.diskTemp'], ['dashboard.storage.io', 'dashboard.storage.ioHint'],
  ] },
  { id: 'load', entries: [
    ['ui.dash.secOverview', 'ui.hint.node'], ['dashboard.guests.title', 'dashboard.guests.hint'], ['dashboard.sections.health', 'ui.hint.avail'],
    ['dashboard.gateway.title', 'dashboard.gateway.note'], ['dashboard.gwBase.zone', 'dashboard.gwBase.hint'],
  ] },
  { id: 'pages', entries: [
    ['nav.infrastructure', 'pages.hint.infrastructure'], ['nav.inventory', 'pages.hint.inventory'], ['pages.templates', 'pages.hint.templates'], ['pages.templateEditor', 'pages.hint.templateEditor'],
    ['nav.network', 'pages.hint.network'], ['netmap.title', 'netmap.hint'], ['pages.alerts', 'pages.hint.alerts'], ['pages.metrics', 'pages.hint.metrics'], ['pages.logs', 'pages.hint.logs'],
    ['nav.backups', 'pages.hint.backups'], ['backup.calendar.title', 'backup.calendar.hint'], ['backup.own.title', 'backup.own.hint'], ['nav.wiki', 'pages.hint.wiki'], ['nav.docs', 'pages.hint.docs'],
    ['nav.scripts', 'pages.hint.scripts'], ['nav.terminal', 'ui.termNote'], ['nav.site', 'pages.hint.site'],
  ] },
  { id: 'work', entries: [
    ['registry.platform', 'registry.platformHint'], ['switchPorts.title', 'switchPorts.hint'], ['architecture.pipelineTitle', 'architecture.pipelineNote'],
    ['fwEvents.kind', 'fwEvents.hint'], ['alerts.cmd.title', 'alerts.cmd.hint'], ['alerts.cmd.query', 'alerts.cmd.queryHint'], ['alerts.cmd.for', 'alerts.cmd.forHint'],
    ['ui.set.bkTitle', 'ui.set.bkInfo'], ['settings.siteModules.on', 'settings.siteModules.hint'], ['settings.notifications.toggleLabel', 'settings.notifications.hint'],
    ['settings.mapAlways.toggleLabel', 'settings.mapAlways.hint'], ['settings.system.version', 'settings.system.versionHint'],
  ] },
]

/** The section, in the language of the page. `say` reads a key; `title` names a group. */
export function hintsSection(say: (key: string) => string, has: (key: string) => boolean): GuideNode {
  return {
    id: 'basics', title: say('guide.basics.title'), md: say('guide.basics.lead'),
    children: HINTS.map((g) => ({
      id: `basics-${g.id}`, title: say(`guide.basics.${g.id}`),
      md: g.entries.filter(([a, b]) => has(a) && has(b)).map(([a, b]) => `**${say(a)}.** ${say(b)}`).join('\n\n'),
    })),
  }
}
