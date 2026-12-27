import { BrowserWindow, session, type Session } from 'electron'
import { join, sep } from 'path'
import { fileURLToPath } from 'url'
import { tmpdir } from 'os'
import { mkdtemp, writeFile, rm } from 'fs/promises'
import { createConverter, readContextOf } from '../core/convert'
import { FOR_PASTING } from '../core/draw-blocks'
import { getReader } from '../core/readers'
import { HEADER_FOOTER_MARGIN_INCHES, normalizePdfOptions } from '../core/pdf-options'
import { ConversionError } from '../core/errors'
import { misnamedNotice } from '../core/detect'
import { mergeHubDocuments } from '../core/merge'
import { mergePdfs, type PdfMergeInput } from '../core/pdf-merge'
import { transformPdfPages } from '../core/pdf-pages'
import { escapeHtml } from '../core/shell'
import { runOcr } from './ocr-host'
import { createSqliteHost } from './sqlite-host'
import { createRenderHost } from './render-host'
import { localFontFiles } from './local-fonts'
import { throwIfCanceled, untilCanceled } from './jobs'
import { looksLikeHeader, rowsToHtmlTable } from '../core/readers/csv'
import { extractPdfPageLines, pdfPagesToHub, type PdfPageSource } from '../core/readers/pdf'
import type { OcrPage } from '../ocr/pipeline'
import { advisePageFit } from '../core/page-fit'
import { chooseOrientation } from '../core/orientation'
import { urlFetchDeps } from './net'
import { isUncFileUrl } from '../core/inline-images'
import { TABLE_TARGETS } from '../core/types'
import type {
  ConvertOptions,
  HubDocument,
  PdfPrintOptions,
  ReadContext,
  ReadOptions,
  SourceFormat,
  TargetFormat,
  WriteResult,
} from '../core/types'

/** Temp folders of the renders in progress; the only files a print may load. */
const renderDirs = new Set<string>()

/**
 * Whether the print window may load `url`: inline content, or a file inside a
 * render's own temp folder. A file: URL with a host is refused outright — on
 * Windows it is a UNC path, and opening one makes an SMB connection that hands
 * the host the user's NTLM hash.
 */
export function printMayLoad(url: string, dirs: Iterable<string> = renderDirs): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'data:' || parsed.protocol === 'blob:' || url === 'about:blank') return true
  if (parsed.protocol !== 'file:' || isUncFileUrl(parsed)) return false
  let path: string
  try {
    path = fileURLToPath(parsed)
  } catch {
    return false
  }
  // Windows paths compare case-insensitively; the drive letter alone can differ.
  const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
  return [...dirs].some((dir) => fold(path).startsWith(fold(dir + sep)))
}

/**
 * The main window's guard: a UNC file: URL (see isUncFileUrl) on Windows,
 * and the page is itself served from file:, so its CSP `'self'` would allow
 * one. Pasted and opened content is meant to reach the editor with embedded
 * images only; this keeps a reference that slipped past from connecting out.
 */
export function blockHostedFileUrls(target: Session): void {
  target.webRequest.onBeforeRequest((details, callback) => {
    let unc = false
    try {
      unc = isUncFileUrl(new URL(details.url))
    } catch {
      /* not a URL Chromium will load */
    }
    callback({ cancel: unc })
  })
}

/**
 * The print window's own session, with the network switched off.
 *
 * The page it prints is built from documents, and Chromium would otherwise
 * fetch anything they reference — with no SSRF guard, no size limit, and from
 * the user's own address. Remote images are embedded or dropped before a
 * writer runs (see resolveRemoteImages), so nothing legitimate is lost; this
 * is what keeps a reference that slipped past that, in a style or a srcset,
 * from going out. An in-memory partition, so the main window is untouched.
 */
let printSession: Session | undefined
function offlinePrintSession(): Session {
  if (!printSession) {
    printSession = session.fromPartition('docconv-print')
    printSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !printMayLoad(details.url) }))
  }
  return printSession
}

function renderTemplate(template: string, titleHtml: string): string {
  return escapeHtml(template)
    .replaceAll('{title}', titleHtml)
    .replaceAll('{date}', '<span class="date"></span>')
    .replaceAll('{page}', '<span class="pageNumber"></span>')
    .replaceAll('{pages}', '<span class="totalPages"></span>')
}

export async function renderHtmlToPdf(html: string, opts?: PdfPrintOptions): Promise<Buffer> {
  // With no options the page is the default one, portrait (the PDF writer always says).
  const { scale, pageSize, landscape, headerFooter, headerText, margins, headerTemplate, footerTemplate } =
    opts ?? { ...normalizePdfOptions(undefined), landscape: false }
  const customMargins = margins
    ? {
        ...(margins.top !== undefined ? { top: margins.top } : {}),
        ...(margins.bottom !== undefined ? { bottom: margins.bottom } : {}),
        ...(margins.left !== undefined ? { left: margins.left } : {}),
        ...(margins.right !== undefined ? { right: margins.right } : {}),
      }
    : undefined
  // Chromium draws header/footer templates inside the page margin: templates
  // need explicit font-size (default renders invisibly) and ~48pt of margin.
  const titleHtml = headerText ?? ''
  const headerFooterOpts = headerFooter
    ? {
        displayHeaderFooter: true,
        headerTemplate: headerTemplate
          ? `<div style="font-size:9px; width:100%; padding:0 0.4in; display:flex; justify-content:space-between;"><span>${renderTemplate(headerTemplate, titleHtml)}</span></div>`
          : `<div style="font-size:9px; width:100%; padding:0 0.4in; display:flex; justify-content:space-between;"><span>${titleHtml}</span><span class="date"></span></div>`,
        footerTemplate: footerTemplate
          ? `<div style="font-size:9px; width:100%; text-align:center;">${renderTemplate(footerTemplate, titleHtml)}</div>`
          : `<div style="font-size:9px; width:100%; text-align:center;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
        margins: {
          top: customMargins?.top ?? HEADER_FOOTER_MARGIN_INCHES,
          bottom: customMargins?.bottom ?? HEADER_FOOTER_MARGIN_INCHES,
          ...(customMargins?.left !== undefined ? { left: customMargins.left } : {}),
          ...(customMargins?.right !== undefined ? { right: customMargins.right } : {}),
        },
      }
    : customMargins
      ? { margins: customMargins }
      : {}
  const dir = await mkdtemp(join(tmpdir(), 'docconv-'))
  renderDirs.add(dir)
  const file = join(dir, 'doc.html')
  await writeFile(file, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, javascript: false, webSecurity: true, session: offlinePrintSession() },
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    await win.loadFile(file)
    const data = await win.webContents.printToPDF({
      printBackground: true,
      scale,
      pageSize,
      landscape,
      // The bookmarks sidebar, one entry per heading, nested by level.
      // Chromium builds the outline from the structure tags, so it writes
      // none for an untagged PDF; the tags (and a screen reader's reading
      // order with them) roughly double the file, measured on a 40-page guide.
      generateDocumentOutline: true,
      generateTaggedPDF: true,
      ...headerFooterOpts,
    })
    return data
  } finally {
    if (!win.isDestroyed()) win.destroy()
    renderDirs.delete(dir)
    await rm(dir, { recursive: true, force: true })
  }
}

/** sql.js in a worker per open database (spec D13); the card asks it for view counts too. */
export const sqliteHost = createSqliteHost()

/**
 * The hidden window that draws diagrams (spec B5). Opened on the first
 * diagram, closed after a minute idle; the editor shares it (render:block,
 * render-ipc.ts), and with it the cache.
 */
export const renderHost = createRenderHost()

/** The fonts a metafile's glyph-numbered text is read with, indexed on first need. */
const fontFiles = localFontFiles()

export const converter = createConverter(renderHtmlToPdf, {
  fetchImages: urlFetchDeps,
  sqlite: sqliteHost,
  renderBlocks: renderHost.renderBlocks,
  fontFiles,
})

/** What the editor's picture copies are made with (render-ipc.ts previewForEditor): the conversions' own host and fonts. */
export const pictureContext = { renderBlocks: renderHost.renderBlocks, fontFiles }

/**
 * OCR pages to one hub document.
 *
 * Pages the OCR pipeline reconstructed as a grid become real `<table>` markup
 * — which is what lets a scanned table reach csv/json/xlsx at all, and what
 * stops columns from collapsing into whitespace on the way to md/docx/pdf.
 * Everything else still goes through the txt reader as paragraphs, and
 * consecutive text pages are handed over in one piece so a paragraph broken
 * across a page boundary is not split into two.
 */
export async function ocrPagesToHub(pages: OcrPage[], filename?: string): Promise<HubDocument> {
  const parts: string[] = []
  let pending: string[] = []
  const flushText = async (): Promise<void> => {
    const text = pending.join('\n\n').trim()
    pending = []
    if (text === '') return
    parts.push((await getReader('txt')({ bytes: Buffer.from(text, 'utf8') })).html)
  }
  for (const page of pages) {
    if (page.grid && page.grid.length > 0) {
      await flushText()
      parts.push(rowsToHtmlTable(page.grid, looksLikeHeader(page.grid)))
      continue
    }
    pending.push(page.text)
  }
  await flushText()
  const hub: HubDocument = { html: parts.join('\n') || '<p></p>' }
  if (filename) {
    hub.title ??= filename
    hub.sourceName ??= filename
  }
  return hub
}

/** The notice converter.read gives a file named as text but read by its contents, for the paths around it. */
function noteMisnamed(bytes: Buffer, filename: string | undefined, source: SourceFormat, ctx: ReadContext): void {
  const notice = misnamedNotice(bytes, filename, source)
  if (notice) ctx.onAdvice?.('misnamed', notice)
}

/** OCR-aware read: image OCR mode, and scanned-pdf recovery when opted in. */
export async function readForConversion(
  bytes: Buffer,
  filename: string | undefined,
  source: SourceFormat,
  ocr: boolean,
  ctx: ReadContext,
  ocrLanguage?: string,
): Promise<HubDocument> {
  throwIfCanceled(ctx.signal)
  if (source === 'image' && ocr) {
    // Past converter.read, which gives this notice for every other reading.
    noteMisnamed(bytes, filename, source, ctx)
    return ocrPagesToHub(await runOcr('image', bytes, ctx, ocrLanguage), filename)
  }
  // A PDF with SOME image-only pages never throws scanned-pdf, so those pages
  // would silently vanish; with --ocr on, fill just those pages from OCR.
  if (source === 'pdf' && ocr) {
    const pageLines = await untilCanceled(extractPdfPageLines({ bytes, filename }), ctx.signal)
    if (pageLines.some((lines) => lines.length === 0)) {
      const recognized = await runOcr('pdf', bytes, ctx, ocrLanguage)
      // Every page contributes its BEST representation, not its lowest common
      // one. Merging through text alone used to drop two things at once: the
      // grid OCR had already reconstructed for a scanned page, and the column
      // geometry of the native pages, which is what their own table detection
      // runs on. Both survived on a wholly scanned PDF and on a plain image,
      // so a scanned table lost its columns only when it sat inside an
      // otherwise-native document — the case hardest to notice.
      const pages: PdfPageSource[] = pageLines.map((lines, i) => {
        if (lines.length > 0) return { kind: 'lines', lines }
        const page = recognized[i]
        if (page?.grid && page.grid.length > 0) return { kind: 'table', rows: page.grid }
        return { kind: 'text', text: page?.text ?? '' }
      })
      noteMisnamed(bytes, filename, source, ctx)
      const hub = pdfPagesToHub(pages)
      if (filename) {
        hub.title ??= filename
        hub.sourceName ??= filename
      }
      return hub
    }
  }
  try {
    return await untilCanceled(converter.read({ bytes, filename }, source, ctx), ctx.signal)
  } catch (err) {
    if (err instanceof ConversionError && err.code === 'scanned-pdf' && ocr) {
      return ocrPagesToHub(await runOcr('pdf', bytes, ctx, ocrLanguage), filename)
    }
    throw err
  }
}

/** Print rendered HTML directly through an offline, sandboxed BrowserWindow. */
export async function printHtml(html: string, owner?: BrowserWindow | null): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), 'docconv-print-'))
  renderDirs.add(dir)
  const file = join(dir, 'doc.html')
  await writeFile(file, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    parent: owner && !owner.isDestroyed() ? owner : undefined,
    webPreferences: { sandbox: true, javascript: false, webSecurity: true, session: offlinePrintSession() },
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    await win.loadFile(file)
    return await new Promise<boolean>((resolvePrint) => {
      win.webContents.print({ silent: false, printBackground: true }, (ok) => resolvePrint(ok))
    })
  } finally {
    if (!win.isDestroyed()) win.destroy()
    renderDirs.delete(dir)
    await rm(dir, { recursive: true, force: true })
  }
}

export async function runConversion(
  bytes: Buffer,
  filename: string | undefined,
  source: SourceFormat,
  target: TargetFormat,
  opts: ConvertOptions,
  ctx: ReadContext,
): Promise<WriteResult> {
  throwIfCanceled(ctx.signal)
  // PDF -> PDF is a re-save, not a re-typesetting: route it through the
  // page-for-page copier so images, signatures and vector art survive.
  // (Rendering the extracted text instead silently discarded all graphics.)
  if (source === 'pdf' && target === 'pdf' && !opts.ocr) {
    noteMisnamed(bytes, filename, source, ctx)
    const copied = await untilCanceled(mergePdfs([{ bytes, name: filename }]), ctx.signal)
    const finalPdf =
      opts.pdf?.pages || opts.pdf?.rotate
        ? await untilCanceled(transformPdfPages(copied, { pages: opts.pdf.pages, rotate: opts.pdf.rotate }), ctx.signal)
        : copied
    return { parts: [{ suffix: '', bytes: finalPdf }] }
  }
  const readCtx: ReadContext = {
    ...(readContextOf(ctx, opts) ?? ctx),
    ...(opts.password ? { password: opts.password } : {}),
    ...(opts.pdf?.pages ? { pages: opts.pdf.pages } : {}),
  }
  // A record source exported to a table format goes row by row, every row,
  // and never through the hub (see core/records.ts).
  if (TABLE_TARGETS.includes(target)) {
    const rows = await untilCanceled(converter.readRows({ bytes, filename }, source, readCtx), ctx.signal)
    if (rows) {
      return untilCanceled(converter.writeRows(rows, target, { signal: ctx.signal, onProgress: ctx.onProgress }), ctx.signal)
    }
  }
  const hub = await readForConversion(bytes, filename, source, opts.ocr === true, readCtx, opts.ocrLanguage)
  // Cancel between read and write: the read cannot be unwound, but nothing
  // downstream — writing, and the file the caller would save — must happen.
  throwIfCanceled(ctx.signal)
  if (target === 'pdf' && opts.pdf) {
    // Tell the user when a different page setup would fit their tables. The
    // paper size is never changed for them; the orientation only in
    // Automatic, the default (orientation.ts), and the advice is about the
    // page Automatic chose. Portrait and Landscape are kept exactly.
    // Page-fit advice is about named paper sizes; an explicit inch page is one
    // this app chose (AZW4), not one the user can act on.
    const named = typeof opts.pdf.pageSize === 'string' ? opts.pdf.pageSize : undefined
    const advice = advisePageFit(hub.html, named, chooseOrientation(hub.html, opts.pdf.landscape, opts.pdf.pageSize).landscape)
    if (advice.suggestion) ctx.onAdvice?.('landscape', advice.reason ?? '', advice.suggestion)
  }
  return untilCanceled(converter.write(hub, target, opts, ctx), ctx.signal)
}

/**
 * The two flavors "copy as HTML" puts on the clipboard: rich, for Word, Teams
 * and Outlook paste targets (FOR_PASTING), and plain, for editors. One read
 * serves both.
 * This used to be two full conversions, and the second ran with no signal at
 * all — so a cancel during it was ignored, the clipboard was overwritten and
 * the reply said "copied". A large PDF was also read twice.
 */
export async function clipboardFlavors(
  bytes: Buffer,
  filename: string | undefined,
  source: SourceFormat,
  opts: ConvertOptions,
  ctx: ReadContext,
): Promise<{ html: string; text: string }> {
  throwIfCanceled(ctx.signal)
  const readCtx: ReadContext = readContextOf(ctx, opts) ?? ctx
  const hub = await readForConversion(bytes, filename, source, opts.ocr === true, readCtx, opts.ocrLanguage)
  throwIfCanceled(ctx.signal)
  // PNG diagrams and PNG copies of SVG images, whatever was chosen: Word and
  // Outlook do not show SVG from pasted HTML (FOR_PASTING).
  const html = await untilCanceled(converter.write(hub, 'html', { ...opts, ...FOR_PASTING }, ctx), ctx.signal)
  const text = await untilCanceled(converter.write(hub, 'txt', opts, ctx), ctx.signal)
  throwIfCanceled(ctx.signal)
  return { html: html.parts[0].bytes.toString('utf8'), text: text.parts[0].bytes.toString('utf8') }
}

export interface MergeItem {
  bytes: Buffer
  filename?: string
  source: SourceFormat
  ocr: boolean
  /** The OCR language, when `ocr` is on. The bundled English when not given. */
  ocrLanguage?: string
  read?: ReadOptions
  /** The folder the input was read from, for its pictures by path (core/local-images.ts). */
  sourceDir?: string
}

/**
 * Merge to any target. Merging TO PDF is a real page-for-page merge: PDF
 * inputs pass through verbatim via pdf-lib (text layers, images, everything —
 * no interpretation, so scanned PDFs merge fine and never need OCR); only
 * non-PDF inputs are rendered to PDF fragments. Other targets concatenate
 * through the HTML hub as before.
 */
export async function mergeToTarget(
  items: MergeItem[],
  target: TargetFormat,
  opts: ConvertOptions,
  headings: boolean,
  ctx: ReadContext,
): Promise<WriteResult> {
  if (items.length === 0) throw new ConversionError('merge-empty', 'Nothing to merge')
  if (target === 'pdf') {
    const fragments: PdfMergeInput[] = []
    for (let i = 0; i < items.length; i++) {
      // Per input, not just per read: a pdf input is copied rather than read,
      // so without this a canceled merge of PDFs ran to the last page.
      throwIfCanceled(ctx.signal)
      const item = items[i]
      const name = item.filename ?? `document ${i + 1}`
      if (item.source === 'pdf') {
        ctx.onProgress?.(`Adding ${name} (${i + 1} of ${items.length})`)
        fragments.push({ bytes: item.bytes, name })
        continue
      }
      ctx.onProgress?.(`Rendering ${name} (${i + 1} of ${items.length})`)
      const hub = await readForConversion(item.bytes, item.filename, item.source, item.ocr, { ...(readContextOf(ctx, { read: item.read, web: opts.web }) ?? ctx), sourceDir: item.sourceDir }, item.ocrLanguage)
      const withHeading = headings
        ? { ...hub, html: `<h1 class="doc-title">${escapeHtml(hub.sourceName ?? name)}</h1>\n${hub.html}` }
        : hub
      const rendered = await untilCanceled(converter.write(withHeading, 'pdf', opts, ctx), ctx.signal)
      fragments.push({ bytes: rendered.parts[0].bytes, name })
    }
    throwIfCanceled(ctx.signal)
    return { parts: [{ suffix: '', bytes: await untilCanceled(mergePdfs(fragments), ctx.signal) }] }
  }
  const hubs: HubDocument[] = []
  for (let i = 0; i < items.length; i++) {
    throwIfCanceled(ctx.signal)
    const item = items[i]
    ctx.onProgress?.(`Reading ${item.filename ?? `document ${i + 1}`} (${i + 1} of ${items.length})`)
    hubs.push(await readForConversion(item.bytes, item.filename, item.source, item.ocr, { ...(readContextOf(ctx, { read: item.read, web: opts.web }) ?? ctx), sourceDir: item.sourceDir }, item.ocrLanguage))
  }
  throwIfCanceled(ctx.signal)
  return untilCanceled(converter.write(mergeHubDocuments(hubs, { headings }), target, opts, ctx), ctx.signal)
}
