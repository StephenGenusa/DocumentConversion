import { mergeSettings, type Settings } from '../core/settings'
import { BUNDLED_LANGUAGE } from '../ocr/languages'
import type { ConvertOptions } from '../core/types'
import type { CliRequest } from './args'

/** What the not-fetched notice names on the command line, which has no Settings → Web. */
export const FETCH_OFF_BY_FLAG = '--no-fetch'
export const FETCH_OFF_BY_FILE = 'the settings file turns fetching off; --fetch turns it on'

/**
 * The options a command-line conversion runs with (settings spec 5.7): the
 * settings - the built-in DEFAULT_SETTINGS, or a file given with --settings -
 * with the flags on top. The same merge the window uses (`mergeSettings`), so
 * a setting means the same thing in both.
 *
 * A flag wins over the file. A flag left off leaves the file's value, so a
 * file's header and footer stays on without --header-footer. A file value
 * that cannot apply to this run is simply not used (a page size for html
 * output); only flags are strict, and args.ts has checked them.
 *
 * `ocrInstalled` says whether a language's pack is on this machine. A file's
 * language that is not installed falls back to English, as the window's does;
 * a flag's is a usage error, since the user asked for it by name.
 */
export function cliConvertOptions(
  settings: Readonly<Settings>,
  req: CliRequest,
  ocrInstalled: (code: string) => boolean,
): { kind: 'ok'; options: ConvertOptions; notes: string[] } | { kind: 'usage'; message: string } {
  if (req.ocrLang && !ocrInstalled(req.ocrLang)) {
    return { kind: 'usage', message: `--ocr-lang: ${req.ocrLang} is not installed; download it in the app first` }
  }
  const notes: string[] = []
  let fileLanguage = settings.ocr.language
  if (!req.ocrLang && !ocrInstalled(fileLanguage)) {
    if (req.ocr) notes.push(`The settings file's OCR language (${fileLanguage}) is not installed; English is used.`)
    fileLanguage = BUNDLED_LANGUAGE
  }
  // Only what a flag set goes in the request: an absent value is the setting's.
  const merged = mergeSettings(
    { ...settings, ocr: { language: fileLanguage } },
    {
      pdf: {
        scale: req.scale,
        pageSize: req.page,
        landscape: req.orientation === 'landscape' ? true : req.orientation === 'portrait' ? false : undefined,
        headerFooter: req.headerFooter ? true : req.noHeaderFooter ? false : undefined,
      },
      documentTheme: req.theme,
      slides: { theme: req.slideTheme },
      renderedFormat: req.diagrams,
      read: {
        jsonAs: req.jsonAs,
        transcriptTimestamps: req.noTimestamps ? false : undefined,
        sqliteViews: req.sqliteViews ? true : undefined,
      },
      ocrLanguage: req.ocrLang,
    },
  )
  const metadata =
    req.title || req.author || req.lang
      ? {
          ...(req.title ? { title: req.title } : {}),
          ...(req.author ? { author: req.author } : {}),
          ...(req.lang ? { language: req.lang } : {}),
        }
      : undefined
  const hasPdfExtras =
    req.margin !== undefined ||
    req.headerTemplate !== undefined ||
    req.footerTemplate !== undefined ||
    req.pages !== undefined ||
    req.rotate !== undefined
  const pdf = hasPdfExtras
    ? {
        ...merged.pdf,
        ...(req.margin !== undefined
          ? { margins: { top: req.margin, bottom: req.margin, left: req.margin, right: req.margin } }
          : {}),
        ...(req.headerTemplate !== undefined ? { headerTemplate: req.headerTemplate, headerFooter: true } : {}),
        ...(req.footerTemplate !== undefined ? { footerTemplate: req.footerTemplate, headerFooter: true } : {}),
        ...(req.pages !== undefined ? { pages: req.pages } : {}),
        ...(req.rotate !== undefined ? { rotate: req.rotate } : {}),
      }
    : merged.pdf
  return {
    kind: 'ok',
    notes,
    options: {
      pdf,
      slides: {
        splitOn: req.split ?? 'auto',
        theme: merged.slideTheme,
        ...(req.slideTransition ? { transition: req.slideTransition } : {}),
        ...(req.slideAspect ? { aspect: req.slideAspect } : {}),
      },
      ...(req.epubSplit || req.noCover
        ? {
            epub: {
              ...(req.epubSplit ? { splitOn: req.epubSplit } : {}),
              ...(req.noCover ? { includeCover: false } : {}),
            },
          }
        : {}),
      ...(metadata ? { metadata } : {}),
      ...(req.toc ? { toc: true, ...(req.tocDepth ? { tocDepth: req.tocDepth } : {}) } : {}),
      ...(req.password !== undefined ? { password: req.password } : {}),
      ...(req.table !== undefined ? { table: req.table } : {}),
      documentTheme: merged.documentTheme,
      renderedFormat: merged.renderedFormat,
      // The settings with no control on the window's screen: mergeSettings
      // never takes them from a request, so the flags are applied here.
      pictureFormat: req.pictures ?? merged.pictureFormat,
      // Each on/off pair: whichever flag was given, else the setting (args.ts
      // has refused both at once).
      codeColor: req.codeColor ? true : req.noCodeColor ? false : merged.codeColor,
      web: {
        fetchPictures: req.fetch ? true : req.noFetch ? false : merged.fetchPictures,
        allowLocalNetwork: req.localNetwork ? true : req.noLocalNetwork ? false : merged.allowLocalNetwork,
        ...(req.noFetch
          ? { offBy: FETCH_OFF_BY_FLAG }
          : !req.fetch && !merged.fetchPictures
            ? { offBy: FETCH_OFF_BY_FILE }
            : {}),
      },
      ocr: req.ocr,
      ocrLanguage: merged.ocrLanguage,
      read: merged.read,
    },
  }
}
