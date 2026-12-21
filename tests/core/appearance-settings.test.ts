import { describe, it, expect } from 'vitest'
import {
  DEFAULT_SETTINGS,
  checkSetting,
  mergeSettings,
  parseSettings,
  withSetting,
} from '../../src/core/settings'
import { parseArgs, checkFlagScope } from '../../src/cli/args'
import { cliConvertOptions } from '../../src/cli/options'

describe('appearance settings schema', () => {
  it('defaults app theme to system, document theme to clean, and slide theme to light', () => {
    expect(DEFAULT_SETTINGS.appearance).toEqual({
      theme: 'system',
      documentTheme: 'clean',
      slideTheme: 'light',
    })
  })

  it('validates and round-trips appearance settings', () => {
    expect(checkSetting({ key: 'appearance.theme', value: 'dark' })).toEqual({
      key: 'appearance.theme',
      value: 'dark',
    })
    expect(checkSetting({ key: 'appearance.theme', value: 'neon' })).toHaveProperty('refused')
    expect(checkSetting({ key: 'appearance.documentTheme', value: 'modern' })).toEqual({
      key: 'appearance.documentTheme',
      value: 'modern',
    })
    expect(checkSetting({ key: 'appearance.documentTheme', value: 'bad' })).toHaveProperty('refused')
    expect(checkSetting({ key: 'appearance.slideTheme', value: 'slate' })).toEqual({
      key: 'appearance.slideTheme',
      value: 'slate',
    })
    expect(checkSetting({ key: 'appearance.slideTheme', value: 'bad' })).toHaveProperty('refused')

    const raw = withSetting(withSetting({}, 'appearance.documentTheme', 'editorial'), 'appearance.slideTheme', 'midnight')
    const parsed = parseSettings(raw)
    expect(parsed.problems).toEqual([])
    expect(parsed.settings.appearance).toEqual({
      theme: 'system',
      documentTheme: 'editorial',
      slideTheme: 'midnight',
    })
  })

  it('merges documentTheme and slideTheme from settings with request overrides', () => {
    const saved = parseSettings({
      appearance: { documentTheme: 'editorial', slideTheme: 'slate' },
    }).settings
    expect(mergeSettings(saved, {})).toMatchObject({
      documentTheme: 'editorial',
      slideTheme: 'slate',
    })
    expect(mergeSettings(saved, { documentTheme: 'modern', slides: { theme: 'paper' } })).toMatchObject({
      documentTheme: 'modern',
      slideTheme: 'paper',
    })
    expect(mergeSettings(saved, { documentTheme: 'bogus', slides: { theme: 'bogus' } })).toMatchObject({
      documentTheme: 'editorial',
      slideTheme: 'slate',
    })
  })
})

describe('CLI --theme and --slide-theme flags', () => {
  it('parses valid --theme and --slide-theme values and rejects invalid ones', () => {
    const okDoc = parseArgs(['note.md', '--to', 'pdf', '--theme', 'modern'])
    expect(okDoc.kind).toBe('ok')
    if (okDoc.kind === 'ok') expect(okDoc.req.theme).toBe('modern')

    const okSlide = parseArgs(['deck.md', '--to', 'revealjs', '--slide-theme', 'slate'])
    expect(okSlide.kind).toBe('ok')
    if (okSlide.kind === 'ok') expect(okSlide.req.slideTheme).toBe('slate')

    expect(parseArgs(['note.md', '--to', 'pdf', '--theme', 'fancy']).kind).toBe('usage')
    expect(parseArgs(['deck.md', '--to', 'revealjs', '--slide-theme', 'neon']).kind).toBe('usage')
  })

  it('enforces strict flag scopes for --theme and --slide-theme', () => {
    expect(checkFlagScope(['--theme'], 'pdf', ['md'])).toBeNull()
    expect(checkFlagScope(['--theme'], 'html', ['md'])).toBeNull()
    expect(checkFlagScope(['--theme'], 'epub', ['md'])).toBeNull()
    expect(checkFlagScope(['--theme'], 'docx', ['md'])).toMatch(/--theme applies only to pdf, html, epub/)

    expect(checkFlagScope(['--slide-theme'], 'revealjs', ['md'])).toBeNull()
    expect(checkFlagScope(['--slide-theme'], 'pdf', ['md'])).toMatch(/--slide-theme applies only to revealjs/)
  })

  it('threads --theme and --slide-theme through cliConvertOptions over settings defaults', () => {
    const saved = parseSettings({
      appearance: { documentTheme: 'editorial', slideTheme: 'paper' },
    }).settings
    const parsed1 = parseArgs(['note.md', '--to', 'pdf'])
    expect(parsed1.kind).toBe('ok')
    if (parsed1.kind === 'ok') {
      const built = cliConvertOptions(saved, parsed1.req, () => true)
      expect(built.kind).toBe('ok')
      if (built.kind === 'ok') {
        expect(built.options.documentTheme).toBe('editorial')
        expect(built.options.slides?.theme).toBe('paper')
      }
    }

    const parsed2 = parseArgs(['deck.md', '--to', 'revealjs', '--slide-theme', 'midnight'])
    expect(parsed2.kind).toBe('ok')
    if (parsed2.kind === 'ok') {
      const built = cliConvertOptions(saved, parsed2.req, () => true)
      expect(built.kind).toBe('ok')
      if (built.kind === 'ok') {
        expect(built.options.slides?.theme).toBe('midnight')
      }
    }
  })
})
