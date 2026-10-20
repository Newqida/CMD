// Topics of alert rules (Events → Alerts groups). Pure — used on the client too.

export const TOPICS = ['availability', 'host', 'hardware', 'storage', 'network', 'containers', 'other'] as const
export type Topic = (typeof TOPICS)[number]

/** The rule's group: its own topic, or a guess from the metric names in the query */
export function topicOf(r: { topic?: Topic; query: string }): Topic {
  if (r.topic) return r.topic
  const q = r.query
  if (/probe_|\bup\b/.test(q)) return 'availability'
  if (/zfs|node_filesystem|smartctl|cmd_hw_raid|disk/.test(q)) return 'storage'
  if (/cmd_hw_|ipmi_/.test(q)) return 'hardware'
  if (/cmd_switch_|cmd_flow_|node_network|nginx|fail2ban/.test(q)) return 'network'
  if (/pve_|container|lxc/.test(q)) return 'containers'
  if (/node_/.test(q)) return 'host'
  return 'other'
}
