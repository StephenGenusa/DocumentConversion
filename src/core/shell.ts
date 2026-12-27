import hljs, { EREADER_HLJS_CSS, HLJS_CSS, inlineHighlightStyles } from './hljs'
import { highlightMarkup } from './code-markup'
import { footnotesForOutput } from './footnotes'
import { headingAnchorsForOutput } from './heading-anchors'
import { documentThemeCss, type DocumentTheme } from './themes'
import { safeDocLang } from './metadata'
import type { HubDocument, TargetFormat } from './types'

export interface ShellOptions {
  /** Target the shell is being rendered for — enables target-specific fidelity (e.g. code highlighting for pdf/html). */
  target?: TargetFormat
  /**
   * Which palette highlighted code takes: the screen one (default), or the
   * e-reader one, whose keywords are bold and comments italic, for a page that
   * is a Kindle book (AZW4) and may be read where color does not reach.
   */
  codePalette?: 'screen' | 'ereader'
  /** Code colored by language (pdf and html): on unless false (ConvertOptions.codeColor). */
  codeColor?: boolean
  /** Inline hljs colors on token spans instead of relying on `<style>` classes (used for clipboard HTML). */
  inlineCodeStyles?: boolean
  /** Visual document theme preset (pdf and html). */
  theme?: DocumentTheme
  /** User-supplied CSS appended after the built-in/theme stylesheet. */
  customCss?: string
  /** The document is pictures alone, one a page (lone-picture.ts), each printed filling its page: the PDF writer says. */
  fillPage?: boolean
  /**
   * Pictures a page in both orientations (orientation.ts): per page whether
   * it is landscape, on a portrait default page, and how much more the top
   * and bottom margins take than the sides, in CSS inches (the header and
   * footer's room, over the zoom). The PDF writer says.
   */
  turnedPages?: { landscape: boolean[]; marginShift: number }
}

/**
 * Notebook cells. A converted notebook used to be an undifferentiated dump:
 * the code and the thing it printed were the SAME gray box, with no execution
 * prompts and nothing marking where input ended and output began.
 *
 * The hub allowlist permits `class` on `pre`/`code` and no other attribute
 * anywhere — anything it passes must round-trip the TipTap editor losslessly —
 * so the reader tags each block with its role — `nb-in`, `nb-output` plus one
 * of `nb-result` / `nb-stream` / `nb-display` (`nb-stderr` for the warning
 * channel), or `nb-error` — and `nb-c<n>` for its prompt number. All the
 * drawing happens here.
 *
 * The gutter is padding INSIDE the block, and the prompt hangs back into it
 * with a negative margin equal to that padding, so nothing can reach the page
 * edge — printToPDF silently clips whatever does. `white-space: pre-wrap` is
 * inherited from the base `pre` rule and must stay: without it long lines are
 * clipped and lost.
 */
const NB_GUTTER = '5.4em'
const NB_CSS = `
  pre.nb-in, pre.nb-output, pre.nb-error {
    padding-left: ${NB_GUTTER};
    border-left: 4px solid transparent; border-radius: 0 6px 6px 0;
  }
  /* A cell reads as one unit: its outputs hug the code, the next cell breathes. */
  pre.nb-in { margin: 1.4em 0 0.3em; background: #f5f6fa; border-left-color: #4053b5; }
  pre.nb-output, pre.nb-error { margin: 0 0 0.3em; }
  pre.nb-output { background: #fcfcfd; border-left-color: #d4d4d8; }
  pre.nb-output.nb-result { background: #fbfbfd; border-left-color: #c2410c; }
  pre.nb-stream { color: #3f3f46; }
  pre.nb-output.nb-stderr { background: #fff8ed; border-left-color: #d97706; color: #7c2d12; }
  pre.nb-error { background: #fef2f2; border-left-color: #dc2626; color: #b91c1c; }
  /* The prompt lives in the gutter the padding reserved, never outside it. */
  pre.nb-in::before, pre.nb-output::before, pre.nb-error::before {
    display: inline-block; width: ${NB_GUTTER}; margin-left: -${NB_GUTTER};
    font-size: 0.85em; font-weight: 600; letter-spacing: -0.02em;
    color: #a1a1aa; white-space: pre; vertical-align: top;
  }
  pre.nb-in::before { content: "In [ ]:"; color: #4053b5; }
  pre.nb-output::before { content: ""; }
  pre.nb-output.nb-result::before { content: "Out[ ]:"; color: #c2410c; }
  pre.nb-error::before { content: "Error:"; color: #dc2626; }
  pre.nb-output.nb-stderr::before { content: "stderr"; color: #b45309; }
  /* A figure output. An img cannot carry a class — the allowlist permits the
     class attribute on pre/code and no other attribute anywhere — so it is
     selected by the alt text src/core/readers/ipynb.ts stamps on every figure
     it inlines. Keep the two in step.

     Without this a plot rendered full-bleed against the page margin while the
     text output beside it sat indented behind a colored rule, so it read as a
     stray picture rather than as the cell's result. border-box is load-bearing:
     with the default content-box the gutter padding is ADDED to the 100% width
     and printToPDF clips whatever leaves the page.

     There is deliberately no ::before here. Generated content on a replaced
     element is not rendered, so an image cannot be given prompt TEXT at all
     within this contract — but Jupyter prompts display_data with nothing
     either, and every figure in the corpus notebooks is display_data. An
     execute_result figure, which Jupyter would prompt "Out[n]", would need a
     non-replaced wrapper allowed to carry a class. */
  img[alt="output image"] {
    display: block; box-sizing: border-box;
    margin: 0 0 0.3em; padding-left: ${NB_GUTTER};
    border-left: 4px solid #d4d4d8; background: #fcfcfd;
  }
`

/**
 * Execution counts are per cell, so their prompts cannot be a static rule.
 * Emit one `content` rule per number actually present in the document; the
 * two-class selector outranks the empty `In [ ]:` / `Out[ ]:` defaults above.
 */
function notebookPromptCss(html: string): string {
  const counts = new Set<string>()
  for (const m of html.matchAll(/class="[^"]*\bnb-c(\d+)\b/g)) counts.add(m[1])
  const rules: string[] = []
  for (const n of [...counts].sort((a, b) => Number(a) - Number(b))) {
    rules.push(`  pre.nb-in.nb-c${n}::before { content: "In [${n}]:"; }`)
    rules.push(`  pre.nb-output.nb-result.nb-c${n}::before { content: "Out[${n}]:"; }`)
  }
  return rules.join('\n')
}

/**
 * Each code block whose language highlight.js knows, colored. The class may
 * carry `hljs` beside the language (a page that was highlighted already), and
 * the body may hold markup a source left in it; the text is what is colored,
 * so no tag is printed literally, and the author's bold, italic and links
 * stay around the colors (code-markup.ts). `skip` names languages left
 * exactly as they came (the epub writer's plaintext).
 */
export function highlightCodeBlocks(html: string, opts?: { skip?: readonly string[] }): { html: string; any: boolean } {
  let any = false
  const out = html.replace(/<code class="(?:hljs )?language-([\w+-]+)(?: hljs)?">([\s\S]*?)<\/code>/g, (match, lang, body) => {
    if (!hljs.getLanguage(lang) || opts?.skip?.includes(lang)) return match
    any = true
    return `<code class="language-${lang} hljs">${highlightMarkup(body, lang)}</code>`
  })
  return { html: out, any }
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const BASE_CSS = `
  :root { color-scheme: light; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.55; color: #1a1a1a; max-width: 46rem;
    margin: 2.5rem auto; padding: 0 1.5rem;
  }
  h1, h2, h3, h4 { line-height: 1.25; margin: 1.6em 0 0.5em; }
  h1 { font-size: 1.9rem; } h2 { font-size: 1.5rem; } h3 { font-size: 1.25rem; }
  /* A heading printed last on a page, its section starting on the next. */
  h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
  p { margin: 0 0 1em; }
  code, pre { font-family: "SFMono-Regular", Consolas, monospace; }
  /* pre-wrap is load-bearing: with overflow alone, printToPDF CLIPS every
     line that runs past the page edge and silently drops the rest. */
  /* Monospace at the prose size prints far larger than it reads: a listing
     took roughly a third more page than it needed, and long lines wrapped
     that would otherwise have fit. Set below the body size, not above the
     minimum legible one. */
  pre {
    background: #f4f4f5; padding: 1em; border-radius: 6px;
    white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;
    font-size: 0.72em; line-height: 1.45;
  }
  code { background: #f4f4f5; padding: 0.15em 0.35em; border-radius: 4px; font-size: 0.88em; }
  /* Inline code inside a <pre> would compound the two reductions. */
  pre code { font-size: inherit; }
  pre code { background: none; padding: 0; }
  blockquote { margin: 0 0 1em; padding: 0.2em 1em; border-left: 4px solid #d4d4d8; color: #52525b; }
  table { border-collapse: collapse; margin: 0 0 1em; }
  th, td { border: 1px solid #d4d4d8; padding: 0.4em 0.7em; }
  /* Wide tables must wrap, never run off the page: printToPDF clips whatever
     overflows, so a 12-column table silently lost its right-hand columns. */
  table { width: 100%; table-layout: fixed; }
  th, td { overflow-wrap: anywhere; word-break: break-word; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  /* An image taller than the page cannot be placed on it, so the renderer
     pushes it to the next page and leaves the current one BLANK — an epub
     whose 1450x2320 cover scaled to 1177px tall produced an empty first page
     and then split the cover across the two after it. Bounding the height as
     well as the width makes any single image fit one page; with only max-*
     constraints the aspect ratio is preserved, so nothing is distorted.
     Viewport units resolve against the page box in paged media. */
  img {
    max-width: 100%;
    max-height: 92vh;
    break-inside: avoid;
  }
  ul, ol { margin: 0 0 1em 1.4em; }
  dl { margin: 0 0 1em; }
  dt { font-weight: 600; }
  dd { margin: 0 0 0.5em 1.4em; }
  sup.fnref a { text-decoration: none; }
  /* Highlighted text: a soft yellow dark text reads on, on screen and on
     paper (printToPDF prints backgrounds). A mark's own color is on it as a
     style, and wins; the hub gives a dark one white text (core/mark.ts). */
  mark { background-color: #fef08a; color: #1a1a1a; padding: 0 0.08em; border-radius: 2px; }
  .footnotes { margin-top: 2.5em; border-top: 1px solid #ddd; font-size: .92em; }
  .footnotes h2 { font-size: 1.1em; }
  a.fnback { text-decoration: none; }
`

/**
 * On paper, a horizontal rule is a page break.
 *
 * `---` in markdown (and a transition in rst, and the seam between messages
 * in an mbox) is the author saying "this is where one part ends and the next
 * begins". Printed, that intent was lost: the rule drew as a thin line and the
 * next section carried on underneath it. The slide splitter already reads an
 * `<hr>` as a hard boundary; print does the same.
 *
 * The break is put on the element AFTER the rule rather than on the rule
 * itself, so a rule that closes the document forces nothing, and two rules in
 * a row are one break, not one break and a blank page. A rule that OPENS the
 * document (markdown-it renders unsupported YAML front matter as one) is
 * exempted, or the first page would be empty. The rule itself is hidden: the
 * page edge is the separator now.
 */
const PDF_PRINT_CSS = `
  hr { display: none; }
  hr + :not(hr) { break-before: page; page-break-before: always; }
  body > hr:first-child + :not(hr) { break-before: auto; page-break-before: auto; }
`

/**
 * A document that is one picture, on paper (ShellOptions.fillPage). Printed
 * at its own size, a 1200 px diagram took the top half of a portrait page
 * and a small one a corner; the page is the picture's, so the picture is
 * given all of it: scaled up or down to the page box (viewport units are the
 * page box in paged media, inside the margins), kept whole and its shape
 * kept (contain), centered. The cage, the body's margin and any wrapper's
 * margin go, or the page box would be overrun and a second, blank page made.
 * Pictures a page (a TIFF of several pages) have a rule between each two,
 * which PDF_PRINT_CSS makes the page break: each fills a page of its own.
 */
const FILL_PAGE_CSS = `
  html { margin: 0; padding: 0; }
  body { margin: 0; padding: 0; max-width: none; }
  body * { margin: 0; padding: 0; }
  img {
    display: block; width: 100%; height: 100vh; max-width: none; max-height: none;
    object-fit: contain; object-position: center;
  }
`

/**
 * Pictures a page, some landscape and some portrait (a fax): each page is
 * printed its own way, the landscape ones on a named page turned sideways
 * (Chromium prints each page at its own size: checked, also with the header
 * and footer and on the Kindle's inch page). Viewport units stay the default
 * (portrait) page's on every page, so a turned page's picture is sized from
 * them: its box is as wide as the default page's is tall and as tall as it
 * is wide, give or take the difference between the top and bottom margins
 * and the sides (marginShift). On a landscape default page Chromium drew the
 * portrait pages small and off center, which is why the default is portrait.
 */
function turnedPagesCss(marginShift: number): string {
  const shift = `${marginShift.toFixed(4)}in`
  return `
  @page picture-landscape { size: landscape; }
  .picture-landscape { page: picture-landscape; }
  .picture-landscape img { width: calc(100vh + ${shift}); height: calc(100vw - ${shift}); }
`
}

/** Each page of pictures a page (split at its rules) in a box naming its page, when it is a landscape one. */
function wrapTurnedPages(body: string, landscape: boolean[]): string {
  const parts = body.split(/(<hr\b[^>]*>)/i)
  // Pages are at the even places, the rules between them at the odd ones.
  return parts
    .map((part, i) => (i % 2 === 0 && landscape[i / 2] ? `<div class="picture-landscape">${part}</div>` : part))
    .join('')
}

/**
 * A task list (GitHub's `- [ ] item`) reaches the hub as items opening with a
 * ballot box, ☐ or ☑ (md.ts). Printed under its bullets as well, each item
 * read "• ☐ Call the movers": the box is the marker. A list whose every item
 * opens with one (as a character or, once serialized, its reference), and
 * holds no list of its own, is drawn without bullets. The PDF writer marks
 * them before it recolors status symbols (emoji.ts turns ☑ into a green ✓).
 */
const TASK_LIST = /<ul>((?:\s*<li>(?:<p>)?(?:[☐☑]|&#(?:x261[01]|974[45]);) (?:(?!<[uo]l[\s>]|<\/li>)[\s\S])*<\/li>)+\s*)<\/ul>/gi
const TASK_LIST_CSS = `
  ul.task-list { list-style: none; margin-left: 0.2em; }
`

/** Each task list marked as one (TASK_LIST). */
export function markTaskLists(html: string): string {
  if (!/[☐☑]|&#(?:x261[01]|974[45]);/i.test(html)) return html
  return html.replace(TASK_LIST, (_, items: string) => `<ul class="task-list">${items}</ul>`)
}

/** Table rows, across the document, up to which tables are laid out by their content. */
export const AUTO_TABLE_ROWS = 500
/** The longest word a table may hold and still be laid out by its content. */
export const AUTO_TABLE_WORD = 28

/**
 * Whether the document's tables are small enough, in rows and in words, to be
 * laid out by their content. The Word writer asks the same (docx.ts sizeTables).
 */
export function autoTables(body: string): boolean {
  if ((body.match(/<tr[\s>]/g)?.length ?? 0) > AUTO_TABLE_ROWS) return false
  for (const table of body.match(/<table[\s>][\s\S]*?<\/table>/g) ?? []) {
    const text = table.replace(/<[^>]*>/g, ' ').replace(/&[#\w]+;/g, 'x')
    for (const word of text.matchAll(/\S+/g)) if (word[0].length > AUTO_TABLE_WORD) return false
  }
  return true
}

export function renderDocumentShell(doc: HubDocument, opts?: ShellOptions): string {
  const title = escapeHtml(doc.title?.trim() || 'Document')
  let body = doc.html
  let css = BASE_CSS
  // Apply curated document theme when rendering prose (never over full-bleed lone-picture pages).
  if (opts?.theme && !opts.fillPage) {
    const themeCss = documentThemeCss(opts.theme)
    if (themeCss) css += themeCss
  }
  // The reading-width cage is right for prose and wrong for data: a wide
  // table needs the whole page, and anything past the edge is clipped away.
  if (body.includes('<table')) css += '\n  body { max-width: none; }\n'
  // Columns sized by what they hold, not shared out evenly: a "#" column or a
  // two-letter code took as much of the page as a column of sentences, and a
  // path in code broke in the middle beside it. Only where that can still fit
  // the page with words kept whole: no word in any table longer than
  // AUTO_TABLE_WORD (a long address or code path needs the even, fixed
  // columns, which may break it anywhere), and only for a document of modest
  // tables: laying out by content measures every cell first, and a
  // 300,000-cell workbook keeps the fixed layout.
  if (body.includes('<table') && autoTables(body)) css += '\n  table { table-layout: auto; }\n  th, td { overflow-wrap: break-word; word-break: normal; }\n'
  // Notebook cell styling costs nothing on a document that has no cells. A
  // figure carries no class, so it is matched on its alt: a cell whose only
  // output is a plot would otherwise leave the block unstyled.
  if (/class="nb-|alt="output image"/.test(body)) css += NB_CSS + notebookPromptCss(body) + '\n'
  if (opts?.target === 'pdf' && body.includes('<hr')) css += PDF_PRINT_CSS
  if (opts?.target === 'pdf' && opts.fillPage) css += FILL_PAGE_CSS
  if (opts?.target === 'pdf' && opts.fillPage && opts.turnedPages) {
    css += turnedPagesCss(opts.turnedPages.marginShift)
    body = wrapTurnedPages(body, opts.turnedPages.landscape)
  }
  body = markTaskLists(body)
  if (body.includes('<ul class="task-list">')) css += TASK_LIST_CSS
  if (opts?.target === 'pdf' || opts?.target === 'html') {
    // Linked notes: the anchors are made here, from labels the hub owns.
    body = footnotesForOutput(body, 'links')
    // Links to the document's own headings, after the notes so they can resolve to one too.
    body = headingAnchorsForOutput(body)
    const highlighted = opts.codeColor === false ? { html: body, any: false } : highlightCodeBlocks(body)
    if (highlighted.any) {
      if (opts.inlineCodeStyles) {
        body = inlineHighlightStyles(highlighted.html, opts.codePalette)
      } else {
        body = highlighted.html
        css += opts.codePalette === 'ereader' ? EREADER_HLJS_CSS : HLJS_CSS
      }
    }
  }
  if (opts?.customCss?.trim()) css += `\n/* Custom CSS */\n${opts.customCss}\n`
  const lang = safeDocLang(doc.docLanguage)
  const metaTags: string[] = []
  if (doc.author?.trim()) metaTags.push(`<meta name="author" content="${escapeHtml(doc.author.trim()).replace(/"/g, '&quot;')}">`)
  if (doc.subject?.trim()) metaTags.push(`<meta name="description" content="${escapeHtml(doc.subject.trim()).replace(/"/g, '&quot;')}">`)
  if (doc.date?.trim()) metaTags.push(`<meta name="date" content="${escapeHtml(doc.date.trim()).replace(/"/g, '&quot;')}">`)
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${metaTags.length > 0 ? `${metaTags.join('\n')}\n` : ''}<style>${css}</style>
</head>
<body>
${body}
</body>
</html>`
}
