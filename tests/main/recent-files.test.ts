import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRecentStore } from '../../src/main/recent-files'

describe('recent files store', () => {
  it('records unique paths newest-first, enforces cap, persists, and clears', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'recent-test-')), 'recent.json')
    const store = createRecentStore(file, 3)
    expect(store.list()).toEqual([])

    store.add('/docs/a.md')
    store.add('/docs/b.pdf')
    store.add('/docs/c.docx')
    store.add('/docs/a.md') // move to front
    expect(store.list().map((r) => r.path)).toEqual(['/docs/a.md', '/docs/c.docx', '/docs/b.pdf'])

    store.add('/docs/d.txt') // evicts oldest (b.pdf)
    expect(store.list().map((r) => r.path)).toEqual(['/docs/d.txt', '/docs/a.md', '/docs/c.docx'])

    // Reload from disk verifies persistence.
    const reloaded = createRecentStore(file, 3)
    expect(reloaded.list().map((r) => r.path)).toEqual(['/docs/d.txt', '/docs/a.md', '/docs/c.docx'])

    reloaded.clear()
    expect(reloaded.list()).toEqual([])
    expect(createRecentStore(file, 3).list()).toEqual([])
  })
})
