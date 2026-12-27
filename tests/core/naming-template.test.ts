import { describe, it, expect } from 'vitest'
import { formatOutputName } from '../../src/core/naming'

describe('formatOutputName', () => {
  it('substitutes placeholders safely and appends extension when omitted', () => {
    const date = new Date('2026-12-27T12:00:00Z')
    expect(
      formatOutputName('{name}-{date}-{index}', {
        name: 'report',
        ext: '.pdf',
        target: 'pdf',
        index: 3,
        date,
      }),
    ).toBe('report-2026-12-27-3.pdf')
    expect(
      formatOutputName('{name}.{target}', {
        name: 'notes',
        ext: '.md',
        target: 'md',
        index: 1,
        date,
      }),
    ).toBe('notes.md')
  })

  it('sanitizes path traversal and illegal filename characters', () => {
    const out = formatOutputName('{name}', {
      name: '../bad:name*?',
      ext: '.pdf',
      target: 'pdf',
      index: 1,
    })
    expect(out).not.toContain('..')
    expect(out).not.toContain(':')
    expect(out).not.toContain('*')
    expect(out).not.toContain('?')
    expect(out).toMatch(/\.pdf$/)
  })
})
