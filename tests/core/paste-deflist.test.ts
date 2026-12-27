import { describe, it, expect } from 'vitest'
import { clearlyMarkdown } from '../../src/core/paste-flavors'

describe('definition-list markdown paste detection', () => {
  it('recognizes a definition-list-only paste as Markdown', () => {
    const glossary = 'API\n:   Application Programming Interface\n\nCLI\n:   Command Line Interface'
    expect(clearlyMarkdown(glossary)).toBe(true)
  })

  it('does not treat plain prose with a colon as a definition list', () => {
    expect(clearlyMarkdown('Note: this is a normal sentence.\nNext line continues prose.')).toBe(false)
    expect(clearlyMarkdown('https://example.com\nSee above for details.')).toBe(false)
    expect(clearlyMarkdown('Meeting\n:not a definition')).toBe(false)
  })
})
