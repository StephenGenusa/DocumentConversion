import { describe, it, expect } from 'vitest'
import { writeRevealJs } from '../../src/core/writers/revealjs'
import { buildStaticSlidesPreview } from '../../src/core/writers/revealjs'

describe('buildStaticSlidesPreview', () => {
  it('strips scripts and lays out every slide section as a visible styled card', async () => {
    const deck = (
      await writeRevealJs(
        { html: '<h1>First Slide</h1><p>Intro.</p><hr><h2>Second Slide</h2><p>Details.</p>', title: 'Talk' },
        { slides: { theme: 'slate', aspect: '16:9' } },
      )
    ).toString('utf8')
    const preview = buildStaticSlidesPreview(deck, { aspect: '16:9' })
    expect(preview).not.toMatch(/<script\b/i)
    expect(preview).toContain('First Slide')
    expect(preview).toContain('Second Slide')
    expect(preview).toContain('--r-background-color: #0f172a')
    expect(preview).toContain('aspect-ratio: 16 / 9')
    expect(preview).toContain('color-scheme: dark')
  })

  it('inverts rendered formula images on dark slide themes but not on light themes', async () => {
    const html = '<h1>Math</h1><p><img data-rendered="formula" src="data:image/svg+xml;base64,AAAA" alt="E=mc^2"></p>'
    const darkDeck = (await writeRevealJs({ html, title: 'Dark' }, { slides: { theme: 'slate' } })).toString('utf8')
    const lightDeck = (await writeRevealJs({ html, title: 'Light' }, { slides: { theme: 'light' } })).toString('utf8')
    expect(darkDeck).toMatch(/img\[data-rendered="formula"\][^}]*invert\(/)
    expect(buildStaticSlidesPreview(darkDeck)).toMatch(/img\[data-rendered="formula"\][^}]*invert\(/)
    expect(lightDeck).not.toMatch(/img\[data-rendered="formula"\][^}]*invert\(/)
  })
})
