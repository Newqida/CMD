// Field lists of the script and wiki article forms (components/RecordForm).
import type { FieldDef } from '@/components/RecordForm'

export const SCRIPT_FIELDS: FieldDef[] = [
  { name: 'title', labelKey: 'form.title', kind: 'text', required: true, wide: true },
  { name: 'language', labelKey: 'form.language', kind: 'select', options: ['bash', 'python', 'yaml'] },
  { name: 'tags', labelKey: 'form.tags', kind: 'tags', placeholder: 'backup, monitoring, docker' },
  { name: 'description', labelKey: 'form.description', kind: 'text', wide: true },
  { name: 'content', labelKey: 'form.script', kind: 'textarea', rows: 16, mono: true, required: true, wide: true },
]

export const ARTICLE_CATEGORIES = ['Linux', 'Docker', 'Proxmox', 'Networking', 'Security', 'ZFS']

export const ARTICLE_FIELDS: FieldDef[] = [
  { name: 'title', labelKey: 'form.title', kind: 'text', required: true, wide: true },
  { name: 'category', labelKey: 'form.category', kind: 'select', options: ARTICLE_CATEGORIES },
  { name: 'tags', labelKey: 'form.tags', kind: 'tags', placeholder: 'vlan, iptables, firewall' },
  { name: 'content', labelKey: 'form.content', kind: 'textarea', rows: 20, mono: true, required: true, wide: true, placeholderKey: 'form.contentPh' },
]
