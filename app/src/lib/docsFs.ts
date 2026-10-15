import path from 'path'
import { promises as fs } from 'fs'

// File source of the Docs section: /data/wiki inside the container (CMD_DOCS_DIR) and the site folders
// mounted into it in docker-compose.override.yml.
// Writes are allowed only into the top-level folders listed in WIKI_FS_WRITABLE.
export const WIKI_ROOT = process.env.WIKI_FS_ROOT || '/data/wiki'

const WRITABLE_ROOTS = (process.env.WIKI_FS_WRITABLE || 'notes')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

// Service entries are hidden (especially .git — thousands of objects).
const SKIP = new Set(['.git', 'node_modules', '.next', '.DS_Store', '.cache'])

const TEXT_EXT = new Set([
  '.md', '.markdown', '.txt', '.yml', '.yaml', '.json', '.sh', '.conf',
  '.properties', '.toml', '.ini', '.js', '.ts', '.tsx', '.jsx', '.css',
  '.html', '.xml', '.log', '.example', '.env', '.cfg', '.service',
])

export function cleanRel(rel: string): string {
  return (rel || '').replace(/^[/\\]+/, '').replace(/\\/g, '/')
}

// Resolves a relative path strictly inside WIKI_ROOT. Throws when leaving the root.
export function resolveSafe(rel: string): string {
  const cleaned = cleanRel(rel)
  const abs = path.resolve(WIKI_ROOT, cleaned)
  if (abs !== WIKI_ROOT && !abs.startsWith(WIKI_ROOT + path.sep)) {
    throw new Error('path escapes root')
  }
  return abs
}

export function topSegment(rel: string): string {
  return cleanRel(rel).split('/')[0] || ''
}

export function isWritable(rel: string): boolean {
  const top = topSegment(rel)
  return top !== '' && WRITABLE_ROOTS.includes(top)
}

export function isTextFile(name: string): boolean {
  const ext = path.extname(name).toLowerCase()
  return TEXT_EXT.has(ext)
}

export interface TreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  writable: boolean
  size?: number
  children?: TreeNode[]
}

export async function buildTree(rel = '', depth = 0): Promise<TreeNode[]> {
  if (depth > 12) return []
  let entries
  try {
    entries = await fs.readdir(resolveSafe(rel), { withFileTypes: true })
  } catch {
    return []
  }
  const nodes: TreeNode[] = []
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue
    const childRel = rel ? `${cleanRel(rel)}/${e.name}` : e.name
    if (e.isDirectory()) {
      nodes.push({
        name: e.name,
        path: childRel,
        type: 'dir',
        writable: isWritable(childRel),
        children: await buildTree(childRel, depth + 1),
      })
    } else if (e.isFile()) {
      let size: number | undefined
      try {
        size = (await fs.stat(resolveSafe(childRel))).size
      } catch {
        size = undefined
      }
      nodes.push({
        name: e.name,
        path: childRel,
        type: 'file',
        writable: isWritable(childRel),
        size,
      })
    }
  }
  nodes.sort((a, b) =>
    a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name),
  )
  return nodes
}
