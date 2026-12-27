import type { HubFeatures, PictureFormat, RenderFormat } from './rendered-blocks'
import type { DocumentTheme, SlideTheme } from './themes'
import type { DocumentMetadata } from './metadata'

/** Formats the app can write. csv/json/xlsx are table extraction, not documents. */
export type TargetFormat =
  | 'txt'
  | 'md'
  | 'docx'
  | 'pdf'
  | 'html'
  | 'epub'
  | 'revealjs'
  | 'azw3'
  | 'azw4'
  | 'odt'
  | 'png'
  | 'jpg'
  | 'csv'
  | 'json'
  | 'xlsx'

/** Formats the app can read. Read-only formats have no writer. */
/**
 * Targets this app can write but cannot read back.
 *
 * `SourceFormat` used to be `TargetFormat | ...`, which quietly assumed every
 * output is also an input. That held while the two lists matched. It stopped
 * holding with slide decks - and stops harder with the Kindle formats - so the
 * divergence is named rather than left implicit, and adding an output-only
 * format now fails to compile until it is listed here.
 */
export type OutputOnlyFormat = 'revealjs' | 'azw3' | 'azw4' | 'png' | 'jpg'

export type SourceFormat =
  | Exclude<TargetFormat, OutputOnlyFormat>
  | 'eml'
  | 'msg'
  | 'csv'
  | 'xlsx'
  | 'rtf'
  | 'image'
  | 'svg'
  | 'metafile'
  | 'code'
  | 'ipynb'
  | 'pptx'
  | 'doc'
  | 'epub'
  | 'mbox'
  | 'odt'
  | 'odp'
  | 'ics'
  | 'asciidoc'
  | 'rst'
  | 'json'
  | 'subtitles'
  | 'opml'
  | 'vcard'
  | 'djot'
  | 'textile'
  | 'sqlite'

export const TARGET_FORMATS: TargetFormat[] = [
  'txt',
  'md',
  'docx',
  'pdf',
  'html',
  'epub',
  'revealjs',
  'azw3',
  'azw4',
  'odt',
  'png',
  'jpg',
  'csv',
  'json',
  'xlsx',
]

/**
 * Targets that present a document as slides, and so keep speaker notes.
 * Every other target has them removed at the write boundary.
 */
export const SLIDE_TARGETS: TargetFormat[] = ['revealjs']

/** Targets that extract tables rather than producing a document. */
export const TABLE_TARGETS: TargetFormat[] = ['csv', 'json', 'xlsx']

/**
 * The formats pasted or dropped text may open in the edit pane, rendered.
 *
 * Pasted text detected as anything else — an .eml body, an mbox archive, a
 * notebook, an iCalendar invite — stays an input card. Those carry structure
 * the pane's schema has no model for (message headers, cell prompts, event
 * fields), and rendering them for editing would quietly discard it.
 */
export const EDITABLE_TEXT_FORMATS = ['md', 'txt'] as const satisfies readonly SourceFormat[]

export type EditableTextFormat = (typeof EDITABLE_TEXT_FORMATS)[number]

export function isEditableTextFormat(format: string): format is EditableTextFormat {
  return (EDITABLE_TEXT_FORMATS as readonly string[]).includes(format)
}

/** One output file. suffix '' is the primary file; '.table-2' etc. insert before the extension. */
export interface WritePart {
  suffix: string
  bytes: Buffer
}

export interface WriteResult {
  parts: WritePart[]
}

export const SOURCE_FORMATS: SourceFormat[] = [
  'txt',
  'md',
  'docx',
  'pdf',
  'html',
  'eml',
  'msg',
  'csv',
  'xlsx',
  'rtf',
  'image',
  'svg',
  'metafile',
  'code',
  'ipynb',
  'pptx',
  'doc',
  'epub',
  'mbox',
  'odt',
  'odp',
  'ics',
  'asciidoc',
  'rst',
  'json',
  'subtitles',
  'opml',
  'vcard',
  'djot',
  'textile',
  'sqlite',
]

export const EXTENSIONS: Record<TargetFormat, string> = {
  txt: '.txt',
  md: '.md',
  docx: '.docx',
  pdf: '.pdf',
  html: '.html',
  epub: '.epub',
  revealjs: '.html',
  azw3: '.azw3',
  azw4: '.azw4',
  odt: '.odt',
  png: '.png',
  jpg: '.jpg',
  csv: '.csv',
  json: '.json',
  xlsx: '.xlsx',
}

export interface HubDocument {
  /** Body-level HTML fragment (no <html>/<body> wrapper). */
  html: string
  title?: string
  /** Document author (distinct from sourceName). */
  author?: string
  /** BCP 47 human language tag (e.g. "en", "fr"). Distinct from `language` (code language). */
  docLanguage?: string
  /** Document subject / description. */
  subject?: string
  /** Document publication/creation date string (e.g. ISO 8601). */
  date?: string
  /** Original filename / URL / "Clipboard" — used for merge headings and PDF header text. */
  sourceName?: string
  /** Dominant code language, when source is 'code'. */
  language?: string
  /**
   * A record source cut to PRINT_RECORD_LIMIT for printing (see records.ts).
   * The editor tells the user an edited copy holds only these records.
   */
  limited?: boolean
  /**
   * Diagrams and formulas the document holds (spec B1), set where every
   * reader's output passes (`convert.ts` `read()`). The input card keeps it,
   * so a control that acts on them is shown only when there are some.
   */
  features?: HubFeatures
}

export interface SourceInput {
  bytes: Buffer
  filename?: string
}

/**
 * The reading choices made on one input's card (spec 2a, V2). Each applies to
 * one kind of input and is ignored by every other reader.
 */
export interface ReadOptions {
  /** JSON records: as a table (the default) or as formatted JSON text. */
  jsonAs?: 'table' | 'text'
  /** Transcripts: show each turn's time (the default) or leave times out. */
  transcriptTimestamps?: boolean
  /** SQLite: each view's results after the tables (off by default: views are listed in the schema). */
  sqliteViews?: boolean
}

/**
 * Settings → Web for one conversion (settings spec 4.2): whether a
 * document's web pictures are fetched, and whether they may come from the
 * local network. Both on when not given. Email and calendar invitations never
 * fetch, whatever this says.
 */
export interface WebPolicy {
  fetchPictures: boolean
  allowLocalNetwork: boolean
  /**
   * What turned fetching off, as the not-fetched notice names it. The
   * window's "Settings → Web" when not given; the command line names its flag
   * or the settings file, since it has no Settings.
   */
  offBy?: string
}

/** Options, cancellation, and progress threaded into readers. */
export interface ReadContext extends ReadOptions {
  ocr?: boolean
  /** Fetching web pictures at read time (Settings → Web). Fetch on, local network allowed, when not given. */
  web?: WebPolicy
  /** The folder the document was read from: its pictures by path are read from there (local-images.ts). */
  sourceDir?: string
  /** Optional password for opening encrypted PDFs. */
  password?: string
  /** Optional 1-based page range (e.g. "1-3, 5") when reading PDFs. */
  pages?: string
  signal?: AbortSignal
  onProgress?: (stage: string, percent?: number) => void
  /** Non-fatal suggestions surfaced to the user (e.g. "this would fit landscape"). */
  onAdvice?: AdviceHandler
}

/** The kinds of non-fatal notice a conversion can give. */
export type AdviceKind =
  | 'landscape'
  | 'doc-tables'
  | 'doc-lists'
  | 'doc-images'
  | 'reformatted'
  | 'records-limited'
  | 'record-error'
  | 'photos-omitted'
  | 'sqlite-wal'
  | 'sqlite-stopped'
  /** A Word equation with a part that is only its linear text (spec B12). */
  | 'equation-partial'
  /** A diagram or formula kept as source (spec B7). Given by write(). */
  | 'render-failed'
  /** Web pictures left as their description because Settings → Web turns fetching off. */
  | 'pictures-not-fetched'
  /** A file named as text read by its contents, a picture or a binary document (detect.ts misnamedNotice). */
  | 'misnamed'

export type AdviceHandler = (
  kind: AdviceKind,
  message: string,
  suggestion?: { pageSize: PdfPageSize; landscape: boolean },
) => void

/**
 * What write() is handed besides the options: drawing diagrams (spec B7) is
 * the part of writing that can be canceled and that has notices to give.
 */
export interface WriteContext {
  signal?: AbortSignal
  onAdvice?: AdviceHandler
  /** How far writing has got: drawing a long run of formulas says so a batch at a time. */
  onProgress?: (stage: string, percent?: number) => void
}

export type PdfPageSize = 'Letter' | 'A4' | 'Legal' | 'A3' | 'Tabloid'

/**
 * An explicit page in inches, for targets whose page size is not the user's to
 * choose. Chromium's printToPDF accepts either a named size or these.
 */
export interface PdfPageInches {
  width: number
  height: number
}

/**
 * The page a Kindle actually has.
 *
 * A 6-inch Kindle is 600x800 at about 167 ppi, so a Letter page renders at
 * roughly a third of the size a reader can follow. AZW4 wraps a PDF rather
 * than reflowing it, which means the page size chosen at render time is the
 * page size on the device, permanently.
 */
export const KINDLE_PAGE_INCHES: PdfPageInches = { width: 3.6, height: 4.8 }

/**
 * The page's orientation: `'auto'` (Automatic, the default) lets the PDF
 * writer choose from the document (orientation.ts); `true` and `false` are
 * Landscape and Portrait, exactly as asked.
 */
export type PdfLandscape = 'auto' | boolean

export interface PdfRenderOptions {
  scale: number
  pageSize: PdfPageSize | PdfPageInches
  landscape: PdfLandscape
  headerFooter: boolean
  /** Derived by the pdf writer from doc.title ?? doc.sourceName (HTML-escaped). Never accepted from the renderer. */
  headerText?: string
  /** Optional margins in inches (top/bottom/left/right). */
  margins?: { top?: number; bottom?: number; left?: number; right?: number }
  /** Optional custom header template supporting {title}, {date}, {page}, {pages}. */
  headerTemplate?: string
  /** Optional custom footer template supporting {title}, {date}, {page}, {pages}. */
  footerTemplate?: string
  /** Optional 1-based page range (e.g. "1-3, 5") for PDF inputs. */
  pages?: string
  /** Optional rotation delta in degrees for PDF inputs. */
  rotate?: 0 | 90 | 180 | 270
}

export interface SlideOptions {
  /**
   * Where one slide ends and the next begins. `auto` uses an explicit rule
   * (`<hr>`) if the document has one, and falls back to `h1` if it does not.
   */
  splitOn?: 'auto' | 'hr' | 'h1' | 'h2'
  /** Visual slide deck theme. */
  theme?: SlideTheme
  /** Reveal.js slide transition style. */
  transition?: 'none' | 'fade' | 'slide' | 'convex' | 'concave' | 'zoom'
  /** Slide aspect ratio ('4:3' default 960x700, or '16:9' 1280x720). */
  aspect?: '4:3' | '16:9'
}

export interface EpubExportOptions {
  /** Where a new chapter starts. */
  splitOn?: 'auto' | 'hr' | 'h1' | 'h2'
  /** Whether to designate the first own picture as the cover image (default true). */
  includeCover?: boolean
}

export interface ConvertOptions {
  pdf?: PdfRenderOptions
  ocr?: boolean
  /** Which language OCR should recognize with. Defaults to the bundled English. */
  ocrLanguage?: string
  slides?: SlideOptions
  /** EPUB/AZW3 chapter splitting and cover choices. */
  epub?: EpubExportOptions
  /** Optional document metadata overrides (title, author, language, subject, date). */
  metadata?: DocumentMetadata
  /** Insert an auto-generated Table of Contents block at the top of the document. */
  toc?: boolean
  /** Deepest heading level included in the generated Table of Contents (1–6, default 3). */
  tocDepth?: number
  /** User-supplied CSS injected into PDF, HTML, EPUB, and reveal.js outputs. */
  customCss?: string
  /** Inline hljs colors on token spans instead of relying on `<style>` classes (clipboard HTML). */
  inlineCodeStyles?: boolean
  /** Optional password for opening encrypted PDFs. */
  password?: string
  /** Single 1-based table index to extract for CSV/JSON outputs. */
  table?: number
  /** Per input: the card's reading choices. Copied into the read context. */
  read?: ReadOptions
  /**
   * Diagrams as SVG or PNG (spec B3, B4), where the target takes SVG
   * (pdf, html, revealjs, epub, azw4); SVG when not given. Word and Kindle
   * (azw3) are always PNG. Ignored where nothing is drawn.
   */
  renderedFormat?: RenderFormat
  /**
   * PNG copies of the document's SVG images for a target that would keep
   * them as SVG (spec D10's Word rule, for HTML that will be pasted into Word
   * or Outlook: see FOR_PASTING). Word and Kindle get them anyway.
   */
  svgImagesAsPng?: boolean
  /**
   * What a picture the target cannot hold (a TIFF in a PDF, a WebP in a
   * Kindle book) is converted to: Automatic when not given (DEFAULT_PICTURE_FORMAT, pictures.ts).
   */
  pictureFormat?: PictureFormat
  /**
   * Code blocks colored by language (Settings → Code, spec 4.4): html, pdf,
   * Word, EPUB, the Kindle books and slides. On when not given; off writes
   * code plain, with no highlight.js spans and no token colors.
   */
  codeColor?: boolean
  /** Visual document theme preset for PDF, HTML, and EPUB outputs. */
  documentTheme?: DocumentTheme
  /** Settings → Web, copied into the read context (ReadContext.web). */
  web?: WebPolicy
}

/** What the page is printed with: the options with the orientation settled (Automatic chosen by the PDF writer). */
export type PdfPrintOptions = Omit<PdfRenderOptions, 'landscape'> & { landscape: boolean }

export type RenderHtmlToPdf = (html: string, opts?: PdfPrintOptions) => Promise<Buffer>
