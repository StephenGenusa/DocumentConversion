import { describe, it, expect } from 'vitest'
import { formatCliError, formatCliNote, formatCliSummary, useColor } from '../../src/cli/format'

describe('CLI TTY formatting', () => {
  it('enables ANSI color only on TTYs when NO_COLOR is unset and TERM is not dumb', () => {
    expect(useColor(true, {})).toBe(true)
    expect(useColor(false, {})).toBe(false)
    expect(useColor(true, { NO_COLOR: '1' })).toBe(false)
    expect(useColor(true, { NO_COLOR: '' })).toBe(true)
    expect(useColor(true, { TERM: 'dumb' })).toBe(false)
  })

  it('formats ERROR and NOTE lines cleanly with or without ANSI color', () => {
    expect(formatCliError('foo.md: unreadable', false)).toBe('ERROR foo.md: unreadable')
    expect(formatCliError('foo.md: unreadable', true)).toContain('\x1b[')
    expect(formatCliError('foo.md: unreadable', true)).toContain('ERROR')
    expect(formatCliError('foo.md: unreadable', true)).toContain('foo.md: unreadable')

    expect(formatCliNote('foo.md', 'Try landscape.', false)).toBe('NOTE foo.md: Try landscape.')
    expect(formatCliNote('foo.md', 'Try landscape.', true)).toContain('\x1b[')
    expect(formatCliNote('foo.md', 'Try landscape.', true)).toContain('NOTE')
  })

  it('formats concise completion summaries with file count, bytes, and elapsed time', () => {
    const ok = formatCliSummary({ written: 3, failed: 0, bytes: 153_600, elapsedMs: 840 }, false)
    expect(ok).toContain('3 files')
    expect(ok).toContain('150 KB')
    expect(ok).toContain('0.8s')
    expect(ok).not.toContain('failed')

    const mixed = formatCliSummary({ written: 1, failed: 2, bytes: 2048, elapsedMs: 1200 }, true)
    expect(mixed).toContain('1 file')
    expect(mixed).toContain('2 failed')
    expect(mixed).toContain('\x1b[')
  })
})
