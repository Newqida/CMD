// Per-page semantic accent color. Синхронизирует хайлайты Sidebar/TopNav,
// PageHeading, кнопки со смыслом страницы:
//   Network / Map    → teal (сетевой поток)
//   Firewall         → rose (security)
//   Infrastructure   → emerald (compute)
//   Alerts           → amber (внимание)
//   Backups / Wiki   → violet (архив/знания)
//   Inventory        → sky (snapshots)
//   Terminal/Scripts → emerald
//   Logs / Settings  → slate
//
// CSS var `--page-accent-r/g/b` ставится на <html> компонентом PageAccentSync.
// Все места, которые должны реагировать на смысл страницы, используют
// `rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))`
// либо helper класс `.text-page-accent` из globals.css.

export interface Accent {
  name: string     // slug для data-атрибута
  rgb:  [number, number, number]
}

export const ACCENTS: Record<string, Accent> = {
  teal:    { name: 'teal',    rgb: [0,   219, 231] },
  emerald: { name: 'emerald', rgb: [16,  185, 129] },
  sky:     { name: 'sky',     rgb: [56,  189, 248] },
  rose:    { name: 'rose',    rgb: [244, 63,  94]  },
  amber:   { name: 'amber',   rgb: [245, 158, 11]  },
  violet:  { name: 'violet',  rgb: [167, 139, 250] },
  slate:   { name: 'slate',   rgb: [148, 163, 184] },
}

// Prefix-match: длиннее правит короче.
const ROUTE_MAP: Array<[string, keyof typeof ACCENTS]> = [
  ['/network',        'teal'   ],
  ['/firewall',       'rose'   ],
  ['/infrastructure', 'emerald'],
  ['/alerts',         'amber'  ],
  ['/backups',        'violet' ],
  ['/wiki',           'violet' ],
  ['/inventory',      'sky'    ],
  ['/terminal',       'emerald'],
  ['/scripts',        'emerald'],
  ['/architecture',   'slate'  ],
  ['/logs',           'slate'  ],
  ['/settings',       'slate'  ],
  ['/',               'teal'   ],   // dashboard fallback
]

export function accentForPath(pathname: string): Accent {
  const match = ROUTE_MAP
    .filter(([prefix]) => pathname === prefix || pathname.startsWith(prefix + '/'))
    .sort((a, b) => b[0].length - a[0].length)[0]
  const key = match ? match[1] : 'teal'
  return ACCENTS[key]
}
