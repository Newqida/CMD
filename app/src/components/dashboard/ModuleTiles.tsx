'use client'

// The "Modules" section of the Dashboard: tiles from the folders of the enabled modules (modules/tiles.ts).
import { useTranslations } from 'next-intl'
import { useModules } from '@/hooks/useInventory'
import { MODULE_TILES } from '@/modules/tiles'
import DashSection from './DashSection'

export default function ModuleTiles({ initialModules }: { initialModules: Record<string, boolean> }) {
  const tu = useTranslations('ui')
  // what the server already knew decides the first frame: a tile of a module that is off must not appear
  // for a second and then go
  const on = useModules(initialModules)
  const tiles = MODULE_TILES.filter(x => on(x.module))
  if (tiles.length === 0) return null
  return (
    <DashSection id="modules" title={tu('dash.secModules')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map(({ module, title, Tile }) => (
          <div key={module} className="bg-surface border border-border rounded-xl p-4">
            <h3 className="text-sm font-medium text-text-primary mb-2">{title}</h3>
            <div className="grid grid-cols-2 gap-2"><Tile /></div>
          </div>
        ))}
      </div>
    </DashSection>
  )
}
