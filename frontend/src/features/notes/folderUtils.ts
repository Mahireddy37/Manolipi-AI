import type { Folder } from '../../data/types'

export interface FlatFolder {
  id: string
  name: string
  depth: number
  parentId: string | null
}

/** Depth-first flattened tree, sorted by name, for tree rendering and <select> options. */
export function flattenFolders(folders: Folder[], exclude?: Set<string>): FlatFolder[] {
  const out: FlatFolder[] = []
  const walk = (parentId: string | null, depth: number) => {
    folders
      .filter((f) => f.parentId === parentId && !exclude?.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((f) => {
        out.push({ id: f.id, name: f.name, depth, parentId })
        walk(f.id, depth + 1)
      })
  }
  walk(null, 0)
  // orphans (parent missing) are shown at the root rather than lost
  const known = new Set(out.map((f) => f.id))
  folders.filter((f) => !known.has(f.id) && !exclude?.has(f.id)).forEach((f) => out.push({ id: f.id, name: f.name, depth: 0, parentId: null }))
  return out
}
