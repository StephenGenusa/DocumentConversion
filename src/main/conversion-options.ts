import { mergeSettings, type Settings } from '../core/settings'
import { normalizeSlideOptions } from '../core/slides'
import type { ConvertOptions, EpubExportOptions, SlideOptions, WebPolicy } from '../core/types'
import type { DocumentMetadata } from '../core/metadata'

/** Settings → Web, for a read that is not a conversion: a paste, a web page opened as an input. */
export function webPolicy(settings: Readonly<Settings>): WebPolicy {
  return { fetchPictures: settings.web.fetchPictures, allowLocalNetwork: settings.web.allowLocalNetwork }
}

/**
 * The options a conversion started from the window runs with (settings spec
 * 5.6): the saved settings, with the request's shown controls on top.
 *
 * The renderer sends only the controls it shows (`appliedOptions`), so a value
 * in `request` is one the user can see and it wins for this conversion; the
 * rest come from `settings`. Picture format, code color and the web settings
 * have no control on the screen and are never read from a request. Each handler takes
 * `settings` once, when its job starts, so a change made during a conversion
 * applies to the next one.
 *
 * Pure: no Electron, so it is tested on its own. The CLI does not come here;
 * it has its own defaults and flags (cli-run.ts).
 */
export function conversionOptions(settings: Readonly<Settings>, request: unknown): ConvertOptions {
  const req = typeof request === 'object' && request !== null ? (request as Record<string, unknown>) : {}
  const merged = mergeSettings(settings, req)
  const pdfReq = typeof req.pdf === 'object' && req.pdf !== null ? (req.pdf as Record<string, unknown>) : {}
  const slidesReq = typeof req.slides === 'object' && req.slides !== null ? (req.slides as Record<string, unknown>) : {}
  const epubReq = typeof req.epub === 'object' && req.epub !== null ? (req.epub as Record<string, unknown>) : {}
  const metaReq = typeof req.metadata === 'object' && req.metadata !== null ? (req.metadata as Record<string, unknown>) : null

  const validMargins = (v: unknown): { top?: number; bottom?: number; left?: number; right?: number } | undefined => {
    if (typeof v !== 'object' || v === null) return undefined
    const m = v as Record<string, unknown>
    const out: { top?: number; bottom?: number; left?: number; right?: number } = {}
    for (const k of ['top', 'bottom', 'left', 'right'] as const) {
      if (typeof m[k] === 'number' && Number.isFinite(m[k]) && m[k] >= 0 && m[k] <= 3) out[k] = m[k]
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  const margins = validMargins(pdfReq.margins)
  const rotate: 0 | 90 | 180 | 270 | undefined =
    pdfReq.rotate === 0 || pdfReq.rotate === 90 || pdfReq.rotate === 180 || pdfReq.rotate === 270
      ? (pdfReq.rotate as 0 | 90 | 180 | 270)
      : undefined
  const pdf = {
    ...merged.pdf,
    ...(margins ? { margins } : {}),
    ...(typeof pdfReq.headerTemplate === 'string' && pdfReq.headerTemplate.trim() ? { headerTemplate: pdfReq.headerTemplate } : {}),
    ...(typeof pdfReq.footerTemplate === 'string' && pdfReq.footerTemplate.trim() ? { footerTemplate: pdfReq.footerTemplate } : {}),
    ...(typeof pdfReq.pages === 'string' && pdfReq.pages.trim() ? { pages: pdfReq.pages.trim() } : {}),
    ...(rotate !== undefined ? { rotate } : {}),
  }

  const transitions = ['none', 'fade', 'slide', 'convex', 'concave', 'zoom'] as const
  const transition =
    typeof slidesReq.transition === 'string' && (transitions as readonly string[]).includes(slidesReq.transition)
      ? (slidesReq.transition as SlideOptions['transition'])
      : undefined
  const aspect = slidesReq.aspect === '4:3' || slidesReq.aspect === '16:9' ? slidesReq.aspect : undefined
  const slides: SlideOptions = {
    ...normalizeSlideOptions(req.slides, merged.slideTheme),
    ...(transition ? { transition } : {}),
    ...(aspect ? { aspect } : {}),
  }

  const epubRules = ['auto', 'hr', 'h1', 'h2'] as const
  const epub: EpubExportOptions | undefined =
    epubReq.includeCover === false ||
    (typeof epubReq.splitOn === 'string' && (epubRules as readonly string[]).includes(epubReq.splitOn))
      ? {
          ...(typeof epubReq.splitOn === 'string' && (epubRules as readonly string[]).includes(epubReq.splitOn)
            ? { splitOn: epubReq.splitOn as EpubExportOptions['splitOn'] }
            : {}),
          ...(typeof epubReq.includeCover === 'boolean' ? { includeCover: epubReq.includeCover } : {}),
        }
      : undefined

  const metadata: DocumentMetadata | undefined = metaReq
    ? {
        ...(typeof metaReq.title === 'string' && metaReq.title.trim() ? { title: metaReq.title.trim() } : {}),
        ...(typeof metaReq.author === 'string' && metaReq.author.trim() ? { author: metaReq.author.trim() } : {}),
        ...(typeof metaReq.language === 'string' && metaReq.language.trim() ? { language: metaReq.language.trim() } : {}),
        ...(typeof metaReq.subject === 'string' && metaReq.subject.trim() ? { subject: metaReq.subject.trim() } : {}),
        ...(typeof metaReq.date === 'string' && metaReq.date.trim() ? { date: metaReq.date.trim() } : {}),
      }
    : undefined

  return {
    pdf,
    slides,
    ...(epub ? { epub } : {}),
    ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
    ...(req.toc === true ? { toc: true } : {}),
    ...(typeof req.tocDepth === 'number' && Number.isInteger(req.tocDepth) && req.tocDepth >= 1 && req.tocDepth <= 6
      ? { tocDepth: req.tocDepth }
      : {}),
    ...(typeof req.customCss === 'string' && req.customCss.trim() ? { customCss: req.customCss } : {}),
    ...(typeof req.password === 'string' && req.password ? { password: req.password } : {}),
    ...(typeof req.table === 'number' && Number.isInteger(req.table) && req.table >= 1 ? { table: req.table } : {}),
    documentTheme: merged.documentTheme,
    renderedFormat: merged.renderedFormat,
    pictureFormat: merged.pictureFormat,
    ocr: req.ocr === true,
    ocrLanguage: merged.ocrLanguage,
    read: merged.read,
    codeColor: merged.codeColor,
    web: webPolicy(settings),
  }
}
