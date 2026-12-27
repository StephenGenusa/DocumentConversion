import { useEffect, useState } from 'react'
import type {
  DocumentMetadata,
  DocumentTheme,
  EpubExportOptions,
  PdfOptions,
  PdfPageSize,
  RenderedFormat,
  SlideOptions,
  SlideTheme,
  TargetFormat,
} from '../../../preload/types'
import { showsOutput, type ControlInput } from '../lib/controls'
import { isClipboardTarget } from '../../../core/target-validity'
import { DEFAULT_PDF_SCALE } from '../../../core/pdf-options'
import { DOCUMENT_THEMES, DOCUMENT_THEME_LABELS, SLIDE_THEMES, SLIDE_THEME_LABELS } from '../../../core/themes'
import { IconBook, IconFileText, IconGrid, IconPresentation } from './editor-icons'

export type { TargetFormat }

const LABELS: Record<TargetFormat, string> = {
  txt: 'Plain text',
  md: 'Markdown',
  docx: 'Word',
  odt: 'ODT',
  pdf: 'PDF',
  html: 'HTML',
  epub: 'EPUB e-book',
  revealjs: 'Slides',
  azw3: 'Kindle (AZW3)',
  azw4: 'Kindle (AZW4)',
  png: 'PNG',
  jpg: 'JPG',
  csv: 'CSV (tables)',
  json: 'JSON (tables)',
  xlsx: 'Excel (tables)',
}

const FORMAT_GROUPS: ReadonlyArray<{ label: string; formats: readonly TargetFormat[] }> = [
  { label: 'Documents', formats: ['pdf', 'docx', 'odt', 'md', 'html', 'txt'] },
  { label: 'Books & slides', formats: ['epub', 'revealjs', 'azw3', 'azw4'] },
  { label: 'Images & tables', formats: ['png', 'jpg', 'csv', 'json', 'xlsx'] },
]

function FormatIcon({ format }: { format: TargetFormat }): React.JSX.Element {
  if (format === 'revealjs') return <IconPresentation />
  if (format === 'epub' || format === 'azw3' || format === 'azw4') return <IconBook />
  if (format === 'csv' || format === 'json' || format === 'xlsx') return <IconGrid />
  return <IconFileText />
}

export const ZOOM_LEVELS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]

/** The zoom steps, with `current` among them in order when it is not one. */
export function zoomLevels(current: number): number[] {
  return ZOOM_LEVELS.includes(current) ? ZOOM_LEVELS : [...ZOOM_LEVELS, current].sort((a, b) => a - b)
}
const PAGE_SIZES: PdfPageSize[] = ['Letter', 'A4', 'Legal', 'A3', 'Tabloid']

export function OutputPicker({
  target,
  onTargetChange,
  onConvert,
  onCopy,
  onPreview,
  busy,
  pdfOptions,
  onPdfOptionsChange,
  slideOptions,
  onSlideOptionsChange,
  epubOptions,
  onEpubOptionsChange,
  metadata,
  onMetadataChange,
  toc = false,
  onTocChange,
  tocDepth = 3,
  onTocDepthChange,
  customCssName,
  onPickCustomCss,
  onClearCustomCss,
  outPattern,
  onOutPatternChange,
  tableCount = 0,
  selectedTable = 0,
  onSelectedTableChange,
  documentTheme = 'clean',
  onDocumentThemeChange,
  renderedFormat = 'svg',
  onRenderedFormatChange,
  allowed,
  inputs = [],
  restrictionLabel,
  copyHidden,
  compact = false,
}: {
  target: TargetFormat
  onTargetChange: (f: TargetFormat) => void
  onConvert: () => void
  onCopy: () => void
  onPreview?: () => void
  busy: boolean
  pdfOptions: PdfOptions
  onPdfOptionsChange: (o: PdfOptions) => void
  slideOptions: SlideOptions
  onSlideOptionsChange: (o: SlideOptions) => void
  epubOptions?: EpubExportOptions
  onEpubOptionsChange?: (o: EpubExportOptions) => void
  metadata?: DocumentMetadata
  onMetadataChange?: (m: DocumentMetadata) => void
  toc?: boolean
  onTocChange?: (v: boolean) => void
  tocDepth?: number
  onTocDepthChange?: (d: number) => void
  customCssName?: string
  onPickCustomCss?: () => void
  onClearCustomCss?: () => void
  outPattern?: string
  onOutPatternChange?: (p: string) => void
  tableCount?: number
  selectedTable?: number
  onSelectedTableChange?: (n: number) => void
  /** Curated visual style for PDF, HTML, and EPUB outputs. */
  documentTheme?: DocumentTheme
  onDocumentThemeChange?: (t: DocumentTheme) => void
  /** Diagrams as SVG or PNG (spec B4), for the session. */
  renderedFormat?: RenderedFormat
  onRenderedFormatChange?: (f: RenderedFormat) => void
  allowed?: TargetFormat[]
  /** What the inputs are, for controls that show only when an input has content they act on. */
  inputs?: ControlInput[]
  restrictionLabel?: string
  copyHidden?: boolean
  /** Collapse into a slim single-row bar (used on the edit screen) with an Options toggle. */
  compact?: boolean
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!compact) setExpanded(false)
  }, [compact])
  const copyable = !copyHidden && isClipboardTarget(target)
  const showPreview = Boolean(
    onPreview &&
      !copyHidden &&
      (target === 'pdf' ||
        target === 'html' ||
        target === 'revealjs' ||
        target === 'epub' ||
        target === 'md' ||
        target === 'txt' ||
        target === 'csv' ||
        target === 'json'),
  )
  const isAllowed = (f: TargetFormat): boolean => !allowed || allowed.includes(f)

  if (compact && !expanded) {
    return (
      <div className="card output-picker output-picker--compact">
        <div className="output-picker__compact-row">
          <span className="card__label output-picker__compact-label">Convert to</span>
          <select
            aria-label="Convert to format"
            value={target}
            onChange={(e) => onTargetChange(e.target.value as TargetFormat)}
          >
            {FORMAT_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.formats.map((f) => (
                  <option key={f} value={f} disabled={!isAllowed(f)}>
                    {LABELS[f]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--mini btn--ghost"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
          >
            Options ▾
          </button>
          <div className="output-picker__compact-actions">
            {showPreview && (
              <button type="button" className="btn btn--mini" onClick={onPreview} disabled={busy}>
                Preview
              </button>
            )}
            {copyable && (
              <button type="button" className="btn btn--mini" onClick={onCopy} disabled={busy}>
                Convert to clipboard
              </button>
            )}
            <button type="button" className="btn btn--primary btn--mini" onClick={onConvert} disabled={busy}>
              {busy ? 'Converting…' : 'Convert & Save'}
            </button>
          </div>
        </div>
      </div>
    )
  }
  // The page: shown with the PDF's other options, and on its own for Word (controls.ts).
  const page = (
    <>
      <label>
        Page
        <select
          value={pdfOptions.pageSize ?? 'Letter'}
          onChange={(e) => onPdfOptionsChange({ ...pdfOptions, pageSize: e.target.value as PdfPageSize })}
        >
          {PAGE_SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label>
        Orientation
        <select
          value={pdfOptions.landscape === true ? 'landscape' : pdfOptions.landscape === false ? 'portrait' : 'auto'}
          title="Automatic turns the page for a wide picture or a document of wide tables"
          onChange={(e) =>
            onPdfOptionsChange({
              ...pdfOptions,
              landscape: e.target.value === 'auto' ? 'auto' : e.target.value === 'landscape',
            })
          }
        >
          <option value="auto">Automatic</option>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>
    </>
  )
  const docStyleSelect =
    showsOutput('documentTheme', target, inputs) && onDocumentThemeChange ? (
      <label>
        Style
        <select
          aria-label="Document style"
          value={documentTheme}
          onChange={(e) => onDocumentThemeChange(e.target.value as DocumentTheme)}
        >
          {DOCUMENT_THEMES.map((t) => (
            <option key={t} value={t}>
              {DOCUMENT_THEME_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
    ) : null

  return (
    <div className="card output-picker">
      <div className="output-picker__head">
        <span className="card__label">Convert to</span>
        {compact && (
          <button
            type="button"
            className="btn btn--mini btn--ghost"
            aria-expanded={true}
            onClick={() => setExpanded(false)}
          >
            Hide options ▴
          </button>
        )}
      </div>
      {/*
        A toggle group. `chip--active` is paint only — without aria-pressed
        every chip announces identically and there is no way to hear which
        output format is currently selected.
      */}
      <div className="chip-groups">
        {FORMAT_GROUPS.map((group) => (
          <div key={group.label} className="chip-group">
            <span className="chip-group__label">{group.label}</span>
            <div className="chips">
              {group.formats.map((f) => (
                <button
                  key={f}
                  className={`chip${target === f ? ' chip--active' : ''}`}
                  aria-pressed={target === f}
                  onClick={() => onTargetChange(f)}
                  disabled={!isAllowed(f)}
                  title={!isAllowed(f) ? `Not valid for ${restrictionLabel ?? 'this input'}` : undefined}
                >
                  <FormatIcon format={f} />
                  <span>{LABELS[f]}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {showsOutput('slideSplit', target, inputs) && (
        <div className="pdf-options">
          <label>
            Theme
            <select
              aria-label="Slide theme"
              value={slideOptions.theme ?? 'light'}
              onChange={(e) => onSlideOptionsChange({ ...slideOptions, theme: e.target.value as SlideTheme })}
            >
              {SLIDE_THEMES.map((t) => (
                <option key={t} value={t}>
                  {SLIDE_THEME_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            New slide at
            <select
              value={slideOptions.splitOn ?? 'auto'}
              onChange={(e) =>
                onSlideOptionsChange({ ...slideOptions, splitOn: e.target.value as SlideOptions['splitOn'] })
              }
            >
              <option value="auto">Automatic</option>
              <option value="hr">A horizontal rule</option>
              <option value="h1">Every heading 1</option>
              <option value="h2">Every heading 2</option>
            </select>
          </label>
          <label>
            Transition
            <select
              aria-label="Slide transition"
              value={slideOptions.transition ?? 'slide'}
              onChange={(e) =>
                onSlideOptionsChange({ ...slideOptions, transition: e.target.value as SlideOptions['transition'] })
              }
            >
              <option value="slide">Slide</option>
              <option value="fade">Fade</option>
              <option value="convex">Convex</option>
              <option value="concave">Concave</option>
              <option value="zoom">Zoom</option>
              <option value="none">None</option>
            </select>
          </label>
          <label>
            Aspect
            <select
              aria-label="Slide aspect ratio"
              value={slideOptions.aspect ?? '4:3'}
              onChange={(e) =>
                onSlideOptionsChange({ ...slideOptions, aspect: e.target.value as SlideOptions['aspect'] })
              }
            >
              <option value="4:3">4:3</option>
              <option value="16:9">16:9</option>
            </select>
          </label>
          <span className="pdf-options__note">
            Automatic splits on a rule if the document has one, otherwise on heading 1 (on heading 2 when heading 1 is only the title).
          </span>
        </div>
      )}
      {(target === 'epub' || target === 'azw3') && epubOptions && onEpubOptionsChange && (
        <div className="pdf-options">
          <label>
            Chapters
            <select
              aria-label="Chapter split"
              value={epubOptions.splitOn ?? 'auto'}
              onChange={(e) =>
                onEpubOptionsChange({ ...epubOptions, splitOn: e.target.value as EpubExportOptions['splitOn'] })
              }
            >
              <option value="auto">Automatic</option>
              <option value="hr">A horizontal rule</option>
              <option value="h1">Every heading 1</option>
              <option value="h2">Every heading 2</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={epubOptions.includeCover !== false}
              onChange={(e) => onEpubOptionsChange({ ...epubOptions, includeCover: e.target.checked })}
            />
            Include cover image
          </label>
        </div>
      )}
      {(target === 'csv' || target === 'json') && tableCount > 1 && onSelectedTableChange && (
        <div className="pdf-options">
          <label>
            Table
            <select
              aria-label="Table to export"
              value={selectedTable}
              onChange={(e) => onSelectedTableChange(Number(e.target.value))}
            >
              <option value={0}>All tables ({tableCount})</option>
              {Array.from({ length: tableCount }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  Table {i + 1}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!showsOutput('pdfOptions', target, inputs) && showsOutput('page', target, inputs) && (
        <div className="pdf-options">{page}</div>
      )}
      {showsOutput('pdfOptions', target, inputs) && (
        <div className="pdf-options">
          {docStyleSelect}
          <label>
            Zoom
            <select
              value={String(pdfOptions.scale ?? DEFAULT_PDF_SCALE)}
              onChange={(e) => onPdfOptionsChange({ ...pdfOptions, scale: Number(e.target.value) })}
            >
              {/* A saved zoom off these steps (settings allow any from 10% to 200%) is shown too. */}
              {zoomLevels(pdfOptions.scale ?? DEFAULT_PDF_SCALE).map((z) => (
                <option key={z} value={z}>
                  {Math.round(z * 100)}%
                </option>
              ))}
            </select>
          </label>
          {page}
          <label>
            <input
              type="checkbox"
              checked={pdfOptions.headerFooter ?? false}
              onChange={(e) => onPdfOptionsChange({ ...pdfOptions, headerFooter: e.target.checked })}
            />
            Header &amp; footer
          </label>
          <label>
            Pages
            <input
              type="text"
              className="pdf-options__text"
              placeholder="All (e.g. 1-3, 5)"
              aria-label="PDF page range"
              value={pdfOptions.pages ?? ''}
              onChange={(e) => onPdfOptionsChange({ ...pdfOptions, pages: e.target.value || undefined })}
            />
          </label>
          <label>
            Rotate
            <select
              aria-label="Rotate PDF pages"
              value={String(pdfOptions.rotate ?? 0)}
              onChange={(e) =>
                onPdfOptionsChange({ ...pdfOptions, rotate: Number(e.target.value) as 0 | 90 | 180 | 270 })
              }
            >
              <option value="0">0°</option>
              <option value="90">90°</option>
              <option value="180">180°</option>
              <option value="270">270°</option>
            </select>
          </label>
          <label>
            Margins (in)
            <input
              type="number"
              min="0"
              max="3"
              step="0.1"
              className="pdf-options__num"
              aria-label="PDF margin in inches"
              placeholder="Auto"
              value={pdfOptions.margins?.top ?? ''}
              onChange={(e) => {
                const raw = e.target.value
                if (raw === '') {
                  onPdfOptionsChange({ ...pdfOptions, margins: undefined })
                } else {
                  const v = Number(raw)
                  onPdfOptionsChange({ ...pdfOptions, margins: { top: v, bottom: v, left: v, right: v } })
                }
              }}
            />
          </label>
          {pdfOptions.headerFooter && (
            <>
              <label>
                Header
                <input
                  type="text"
                  className="pdf-options__text"
                  placeholder="{title} — {date}"
                  aria-label="PDF header template"
                  value={pdfOptions.headerTemplate ?? ''}
                  onChange={(e) => onPdfOptionsChange({ ...pdfOptions, headerTemplate: e.target.value || undefined })}
                />
              </label>
              <label>
                Footer
                <input
                  type="text"
                  className="pdf-options__text"
                  placeholder="Page {page} of {pages}"
                  aria-label="PDF footer template"
                  value={pdfOptions.footerTemplate ?? ''}
                  onChange={(e) => onPdfOptionsChange({ ...pdfOptions, footerTemplate: e.target.value || undefined })}
                />
              </label>
            </>
          )}
        </div>
      )}
      {!showsOutput('pdfOptions', target, inputs) && docStyleSelect && <div className="pdf-options">{docStyleSelect}</div>}
      {showsOutput('renderedFormat', target, inputs) && onRenderedFormatChange && (
        <div className="pdf-options">
          <label>
            Diagrams and formulas
            <select value={renderedFormat} onChange={(e) => onRenderedFormatChange(e.target.value as RenderedFormat)}>
              <option value="svg">Sharp (SVG)</option>
              <option value="png">Image (PNG)</option>
            </select>
          </label>
        </div>
      )}
      {(onMetadataChange || onTocChange || onPickCustomCss || (copyHidden && onOutPatternChange)) && (
        <details className="pdf-options__more">
          <summary>More options (metadata, ToC, custom CSS)</summary>
          <div className="pdf-options">
            {onMetadataChange && (
              <>
                <label>
                  Title
                  <input
                    type="text"
                    className="pdf-options__text"
                    placeholder="Auto"
                    value={metadata?.title ?? ''}
                    onChange={(e) => onMetadataChange({ ...metadata, title: e.target.value || undefined })}
                  />
                </label>
                <label>
                  Author
                  <input
                    type="text"
                    className="pdf-options__text"
                    placeholder="Optional"
                    value={metadata?.author ?? ''}
                    onChange={(e) => onMetadataChange({ ...metadata, author: e.target.value || undefined })}
                  />
                </label>
                <label>
                  Language
                  <input
                    type="text"
                    className="pdf-options__num"
                    placeholder="en"
                    value={metadata?.language ?? ''}
                    onChange={(e) => onMetadataChange({ ...metadata, language: e.target.value || undefined })}
                  />
                </label>
              </>
            )}
            {onTocChange && (
              <>
                <label>
                  <input type="checkbox" checked={toc} onChange={(e) => onTocChange(e.target.checked)} />
                  Table of Contents
                </label>
                {toc && onTocDepthChange && (
                  <label>
                    Depth
                    <select value={String(tocDepth)} onChange={(e) => onTocDepthChange(Number(e.target.value))}>
                      {[1, 2, 3, 4, 5, 6].map((d) => (
                        <option key={d} value={d}>
                          H1–H{d}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            {onPickCustomCss && (
              <label>
                Custom CSS
                <button type="button" className="btn btn--mini" onClick={onPickCustomCss}>
                  {customCssName ? customCssName : 'Choose CSS…'}
                </button>
                {customCssName && onClearCustomCss && (
                  <button type="button" className="btn btn--mini btn--ghost" onClick={onClearCustomCss}>
                    Clear
                  </button>
                )}
              </label>
            )}
            {copyHidden && onOutPatternChange && (
              <label>
                Filename pattern
                <input
                  type="text"
                  className="pdf-options__text"
                  placeholder="{name}"
                  value={outPattern ?? ''}
                  onChange={(e) => onOutPatternChange(e.target.value)}
                />
              </label>
            )}
          </div>
        </details>
      )}
      <div className="convert-actions">
        <button className="btn btn--primary btn--block" onClick={onConvert} disabled={busy}>
          {busy ? 'Converting…' : 'Convert & Save'}
        </button>
        {showPreview && (
          <button type="button" className="btn btn--block" onClick={onPreview} disabled={busy}>
            Preview
          </button>
        )}
        {copyable && (
          <button className="btn btn--block" onClick={onCopy} disabled={busy}>
            Convert to clipboard
          </button>
        )}
      </div>
    </div>
  )
}
