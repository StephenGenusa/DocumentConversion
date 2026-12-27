import { splitSlides, type SplitOn } from '../slides'
import { footnotesForOutput } from '../footnotes'
import { headingAnchorsForOutput } from '../heading-anchors'
import { escapeHtml, highlightCodeBlocks, markTaskLists } from '../shell'
import { slideThemeCss } from '../themes'
import { safeDocLang } from '../metadata'
import { DARK_CODE_GROUND, DARK_CODE_TEXT, HLJS_CSS, HLJS_DARK_CSS } from '../hljs'
import { relativeLuminance } from '../css-color'
import { REVEAL_CSS, REVEAL_JS, REVEAL_NOTES_PLUGIN, REVEAL_VERSION } from '../assets/reveal.generated'
import type { ConvertOptions, HubDocument } from '../types'
import { parseDocument } from 'htmlparser2'
import { textContent } from 'domutils'

/**
 * A reveal.js deck as one self-contained HTML file.
 *
 * Everything is inlined - engine, CSS, notes plugin - because the file has to
 * open with no network and no sibling directory. That is the same promise the
 * rest of the app makes, and a deck that silently needs a CDN would break it in
 * the one place a user is least able to notice: on stage.
 *
 * Roughly 240 KB of runtime per deck. Most of that is unavoidable if reveal is
 * the engine; the one saving taken is the theme, `simple` at 5 KB rather than
 * the stock `white` at 561 KB, which embeds a webfont as base64.
 *
 * Images are already data URIs by the time the hub reaches a writer, so a deck
 * with pictures is still one file.
 */

/**
 * Code is colored here, as static hljs spans styled by class, not by reveal's
 * highlight plugin: that colors in the browser and brings its own theme, and
 * this deck must open as it is. The palette follows the slide: on a light one
 * (the `simple` theme that ships is white with black text) the screen palette
 * the html and pdf share (GitHub light), on that palette's faint ground so the
 * block reads as code beside the slide's prose; on a dark one, GitHub dark on
 * its dark ground: the light palette's dark colors sink into a black slide,
 * and its pale block glares on one. Plain text and the blocks that are
 * drawn (formulas, diagrams) are left as they came; the notes are words for
 * the speaker and are not colored.
 */
const LEFT_AS_IS = ['plaintext', 'text', 'math', 'mermaid', 'dot']

/**
 * The code palette for a deck in this theme's CSS: dark when the slide's
 * `--r-background-color` is (black text reads worse on it than white, below
 * a luminance of about 0.18), light otherwise, and light when it names no
 * color that can be read (a var(), a gradient).
 */
export function isDarkSlideTheme(themeCss: string): boolean {
  const declared = [...themeCss.matchAll(/--r-background-color:\s*([^;}]+)/g)].pop()?.[1]
  const luminance = declared === undefined ? undefined : relativeLuminance(declared)
  // Where white text and black text contrast equally: (1 + 0.05) / (L + 0.05) = (L + 0.05) / 0.05.
  return luminance !== undefined && luminance < Math.sqrt(1.05 * 0.05) - 0.05
}

const DARK_SLIDE_FORMULA_CSS = '\n  .reveal section img[data-rendered="formula"] { filter: invert(0.92) hue-rotate(180deg); }\n'

export function codeCss(themeCss: string): string {
  return isDarkSlideTheme(themeCss)
    ? `
  .reveal pre code.hljs { background: ${DARK_CODE_GROUND}; color: ${DARK_CODE_TEXT}; }
${HLJS_DARK_CSS}`
    : `
  .reveal pre code.hljs { background: #f6f8fa; color: #24292f; }
${HLJS_CSS}`
}

/**
 * A slide fitted to the slide: a document's section is cut into a slide as
 * it is, and a long one ran off the bottom (and a wide table off the side)
 * with no way to see the rest. When a slide is shown, its text is made
 * smaller in steps until it fits, down to 40%, its pictures with it; one that
 * still does not fit scrolls. A slide that fits is left as written. Pictures
 * are decoded first, so their height is counted.
 */
/*
 * A title is fitted first, so a title slide shows a smaller title rather
 * than everything smaller. The theme sets headings in capitals, 2.5em for a
 * title: a long title filled the slide in four lines of capitals, which are
 * hard to read. A title that fits on one line keeps the theme's look; one that
 * wraps is set as written and made smaller until it takes two lines, then
 * smaller still if that alone makes the slide fit, but no smaller than a
 * section heading (1.6em). A slide that needs more than that is made smaller
 * as a whole, its title at its two-line size: shrunk to 1.6em first and then
 * with the rest, a title ended up the size of the text under it.
 */
export const FIT_SLIDES_JS = `(function () {
  var W = 960, H = 700, TITLE_LEAST = 1.6
  function lines(h) {
    var cs = getComputedStyle(h)
    return Math.round(h.offsetHeight / (parseFloat(cs.lineHeight) || 1.2 * parseFloat(cs.fontSize)))
  }
  function title(slide, h) {
    if (lines(h) > 1) h.style.textTransform = 'none'
    var em = parseFloat(getComputedStyle(h).fontSize) / parseFloat(getComputedStyle(slide).fontSize)
    function smaller() { em = Math.max(TITLE_LEAST, em - 0.1); h.style.fontSize = em.toFixed(2) + 'em' }
    while (lines(h) > 2 && em > TITLE_LEAST) smaller()
    var kept = h.style.fontSize, keptEm = em
    while (slide.scrollHeight > H && em > TITLE_LEAST) smaller()
    if (slide.scrollHeight > H) { h.style.fontSize = kept; em = keptEm }
  }
  function fit(slide) {
    if (!slide || slide.getAttribute('data-fitted')) return
    slide.setAttribute('data-fitted', '1')
    var titles = slide.querySelectorAll('h1')
    for (var t = 0; t < titles.length; t++) title(slide, titles[t])
    var imgs = slide.querySelectorAll('img')
    var size = 100
    function apply() {
      slide.style.fontSize = size === 100 ? '' : size + '%'
      for (var i = 0; i < imgs.length; i++) if (!imgs[i].hasAttribute('data-rendered') || imgs[i].getAttribute('data-rendered') !== 'formula') imgs[i].style.maxHeight = Math.round(0.7 * H * size / 100) + 'px'
    }
    apply()
    while ((slide.scrollHeight > H || slide.scrollWidth > W) && size > 40) { size -= 5; apply() }
    if (slide.scrollHeight > H) { slide.style.height = H + 'px'; slide.style.overflowY = 'auto' }
    Reveal.layout()
  }
  function when(slide) {
    var imgs = slide ? slide.querySelectorAll('img') : []
    var ready = []
    for (var i = 0; i < imgs.length; i++) if (imgs[i].decode) ready.push(imgs[i].decode().catch(function () {}))
    Promise.all(ready).then(function () { fit(slide) })
  }
  Reveal.on('ready', function (e) { when(e.currentSlide) })
  Reveal.on('slidechanged', function (e) { when(e.currentSlide) })
})();`

/**
 * The theme draws every picture in a slide as a framed block of its own. A
 * formula in a sentence was torn out of its line, and the line broken around
 * it; a drawn diagram got a frame it does not have anywhere else. Pictures
 * sit centered without a frame; a formula stays in its line, a display one
 * centered on its own.
 */
export const DECK_CSS = `
  .reveal section img { border: 0; background: none; margin: 0.4em auto; }
  .reveal section img[data-rendered="formula"] { display: inline; margin: 0; }
  .reveal ul.task-list { list-style: none; }
  .reveal mark { background-color: #fef08a; color: #1a1a1a; padding: 0 0.08em; border-radius: 2px; }
`

/**
 * Section headings are set as written, all through the deck, when one of
 * them would not fit on one line in the theme's capitals: a heading of two
 * lines of capitals is hard to read, and one heading in a different case from
 * the rest looks like a mistake. These are about the letters one line holds
 * at each level's size (h2 1.6em, h3 1.3em, the rest 1em). The title (h1)
 * is fitted on its own slide by FIT_SLIDES_JS.
 */
const ONE_LINE_OF_CAPITALS: Record<string, number> = { h2: 22, h3: 27, h4: 35, h5: 35, h6: 35 }

export function sectionHeadingsCss(slidesHtml: string[]): string {
  const long = slidesHtml.some((html) =>
    [...html.matchAll(/<(h[2-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)].some(
      (m) => textContent(parseDocument(m[2])).trim().length > ONE_LINE_OF_CAPITALS[m[1].toLowerCase()],
    ),
  )
  return long ? '\n  .reveal h2, .reveal h3, .reveal h4, .reveal h5, .reveal h6 { text-transform: none; }\n' : ''
}

/**
 * Strip reveal.js scripts and lay out every `<section>` as a visible static
 * slide card using the deck's own theme and code-highlight stylesheets.
 * Used for in-app preview inside a strict `sandbox=""` iframe where inline JS
 * is intentionally blocked by CSP.
 */
export function buildStaticSlidesPreview(deckHtml: string, opts: { aspect?: '4:3' | '16:9' } = {}): string {
  const ratio = opts.aspect === '16:9' ? '16 / 9' : '4 / 3'
  const noScripts = deckHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  const overrideCss = `<style>
  html, body {
    color-scheme: dark;
    height: auto !important;
    min-height: 100%;
    overflow: auto !important;
    background: #1e2430 !important;
    margin: 0 !important;
    padding: 20px !important;
    box-sizing: border-box;
  }
  .reveal {
    height: auto !important;
    overflow: visible !important;
    font-family: var(--r-main-font, -apple-system, "Segoe UI", Roboto, sans-serif);
    font-size: 20px !important;
  }
  .reveal .slides {
    position: static !important;
    inset: auto !important;
    width: auto !important;
    height: auto !important;
    transform: none !important;
    display: flex !important;
    flex-direction: column !important;
    gap: 20px !important;
    align-items: center !important;
    text-align: left !important;
    counter-reset: slide-num;
  }
  .reveal .slides > section {
    position: relative !important;
    display: flex !important;
    flex-direction: column !important;
    justify-content: center !important;
    opacity: 1 !important;
    visibility: visible !important;
    transform: none !important;
    width: min(820px, 100%) !important;
    aspect-ratio: ${ratio};
    box-sizing: border-box !important;
    padding: 40px 52px !important;
    background: var(--r-background-color, #ffffff) !important;
    color: var(--r-main-color, #18181b) !important;
    border-radius: 8px !important;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35) !important;
    overflow: hidden !important;
    counter-increment: slide-num;
  }
  .reveal .slides > section::after {
    content: counter(slide-num);
    position: absolute;
    right: 16px;
    bottom: 12px;
    font-size: 12px;
    opacity: 0.55;
  }
  .reveal .slides > section aside.notes { display: none !important; }
  .reveal .slides > section img { max-width: 100% !important; max-height: 60% !important; object-fit: contain; }
  .reveal .slides > section pre { max-width: 100%; overflow: auto; }
  .reveal .slides > section table { width: 100%; border-collapse: collapse; }
</style>`
  return noScripts.includes('</head>') ? noScripts.replace('</head>', `${overrideCss}\n</head>`) : `${overrideCss}${noScripts}`
}

/** reveal expects `<aside class="notes">`; the hub carries a bare `<aside>`. */
function notesMarkup(notes: string[]): string {
  if (notes.length === 0) return ''
  return `<aside class="notes">${notes.join('')}</aside>`
}

/**
 * Links to the deck's own headings (heading-anchors.ts). reveal.js moves to a
 * slide on `#/name`, finding the element with that id and going to the slide
 * that holds it; a bare `#name` would only scroll the page under the deck.
 */
function linkSlides(html: string): string {
  return headingAnchorsForOutput(html).replace(/(<a\b[^>]*\bhref=")#(?!\/)/g, '$1#/')
}

export async function writeRevealJs(doc: HubDocument, opts?: ConvertOptions): Promise<Buffer> {
  // A deck has no notes pane of its own; the notes are the last slide's text.
  const slides = splitSlides(linkSlides(markTaskLists(footnotesForOutput(doc.html, 'plain'))), { splitOn: (opts?.slides?.splitOn as SplitOn) ?? 'auto' })
  const title = doc.title?.trim() || doc.sourceName?.trim() || 'Presentation'

  let colored = false
  /*
   * An empty deck still has to be a valid document. Emitting a file with no
   * <section> gives reveal nothing to show and looks like a corrupted export,
   * so say what happened instead.
   */
  const sections =
    slides.length > 0
      ? slides
          .map((s) => {
            const code = opts?.codeColor === false ? { html: s.html, any: false } : highlightCodeBlocks(s.html, { skip: LEFT_AS_IS })
            colored ||= code.any
            return `<section>${code.html}${notesMarkup(s.notes)}</section>`
          })
          .join('\n')
      : '<section><p>This document had no content to put on a slide.</p></section>'

  const themeCss = slideThemeCss(opts?.slides?.theme)
  const combinedThemeCss = `${REVEAL_CSS}\n${themeCss}`
  const isWide = opts?.slides?.aspect === '16:9'
  const slideW = isWide ? 1280 : 960
  const slideH = isWide ? 720 : 700
  const transition = opts?.slides?.transition ?? 'slide'
  const lang = safeDocLang(doc.docLanguage)
  const customCss = opts?.customCss?.trim() ? `<style>${opts.customCss}</style>\n` : ''

  return Buffer.from(
    `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<!-- reveal.js ${REVEAL_VERSION}, MIT, (C) Hakim El Hattab and contributors -->
<style>${REVEAL_CSS}</style>
<style>${themeCss}</style>
<style>${DECK_CSS}${sectionHeadingsCss(slides.map((s) => s.html))}${isDarkSlideTheme(combinedThemeCss) ? DARK_SLIDE_FORMULA_CSS : ''}</style>
${colored ? `<style>${codeCss(combinedThemeCss)}</style>\n` : ''}${customCss}</head>
<body>
<div class="reveal"><div class="slides">
${sections}
</div></div>
<script>${REVEAL_JS}</script>
<script>${REVEAL_NOTES_PLUGIN}</script>
<script>
Reveal.initialize({ hash: true, slideNumber: 'c/t', width: ${slideW}, height: ${slideH}, transition: '${transition}', plugins: [ RevealNotes ] });
${FIT_SLIDES_JS.replace('var W = 960, H = 700,', `var W = ${slideW}, H = ${slideH},`)}
</script>
</body>
</html>
`,
    'utf8',
  )
}
