import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

export interface RecentFileEntry {
  path: string
  name: string
  openedAt: number
}

export interface RecentStore {
  list(): RecentFileEntry[]
  add(path: string): RecentFileEntry[]
  clear(): void
}

const DEFAULT_MAX = 15

/**
 * Persistent recent-files list stored as JSON in userData.
 * Stores only real disk file paths (never pasted or untitled content).
 */
export function createRecentStore(filePath: string, maxEntries = DEFAULT_MAX): RecentStore {
  function read(): RecentFileEntry[] {
    if (!existsSync(filePath)) return []
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed.filter(
        (e): e is RecentFileEntry =>
          typeof e === 'object' &&
          e !== null &&
          typeof e.path === 'string' &&
          typeof e.name === 'string' &&
          typeof e.openedAt === 'number',
      )
    } catch {
      return []
    }
  }

  function write(entries: RecentFileEntry[]): void {
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(filePath, JSON.stringify(entries, null, 2), 'utf8')
    } catch {
      // Ignore write failures; recent files are a convenience only.
    }
  }

  return {
    list: () => read().slice(0, maxEntries),
    add: (path: string) => {
      const trimmed = path.trim()
      if (!trimmed) return read().slice(0, maxEntries)
      const existing = read().filter((e) => e.path !== trimmed)
      const next = [{ path: trimmed, name: basename(trimmed) || trimmed, openedAt: Date.now() }, ...existing].slice(
        0,
        maxEntries,
      )
      write(next)
      return next
    },
    clear: () => {
      write([])
    },
  }
}
