// Settings tabs — shared by the server page (which tab to render) and the client tab bar.
export type SettingsTab = 'account' | 'appearance' | 'access' | 'agents' | 'sources' | 'modules' | 'system'

export const TABS: { id: SettingsTab; adminOnly?: boolean }[] = [
  { id: 'account' },
  { id: 'appearance' },
  { id: 'access', adminOnly: true },
  { id: 'agents', adminOnly: true },
  { id: 'sources', adminOnly: true },
  { id: 'modules', adminOnly: true },
  { id: 'system', adminOnly: true },
]
