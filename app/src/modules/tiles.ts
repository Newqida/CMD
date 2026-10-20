'use client'

// Dashboard tiles of modules. A module that wants a tile puts modules/<id>/tile.tsx (a client component that renders
// one or more <Stat>s from its store data, or nothing) and adds a line here. The Dashboard shows the tiles of the
// enabled modules in one "Modules" section (components/dashboard/ModuleTiles.tsx).
import type { ComponentType } from 'react'
import ZerotierTile from './zerotier/tile'

export const MODULE_TILES: { module: string; title: string; Tile: ComponentType }[] = [
  { module: 'zerotier', title: 'ZeroTier', Tile: ZerotierTile },
]
