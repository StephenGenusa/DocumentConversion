import type {
  DocumentTheme,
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
  pdf: 'PDF',
  html: 'HTML',
  epub: 'EPUB e-book',
  revealjs: 'Slides',
  azw3: 'Kindle (AZW3)',
  azw4: 'Kindle (AZW4)',
  csv: 'CSV (tables)',
  json: 'JSON (tables)',
  xlsx: 'Excel (tables)',
}

const FORMAT_GROUPS: ReadonlyArray<{ label: string; formats: readonly TargetFormat[] }> = [
  { label: 'Documents', formats: ['pdf', 'docx', 'md', 'html', 'txt'] },
  { label: 'Books & slides', formats: ['epub', 'revealjs', 'azw3', 'azw4'] },
  { label: 'Tables', formats: ['csv', 'json', 'xlsx'] },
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
  busy,
  pdfOptions,
  onPdfOptionsChange,
  slideOptions,
  onSlideOptionsChange,
  documentTheme = 'clean',
  onDocumentThemeChange,
  renderedFormat = 'svg',
  onRenderedFormatChange,
  allowed,
  inputs = [],
  restrictionLabel,
  copyHidden,
}: {
  target: TargetFormat
  onTargetChange: (f: TargetFormat) => void
  onConvert: () => void
  onCopy: () => void
  busy: boolean
  pdfOptions: PdfOptions
  onPdfOptionsChange: (o: PdfOptions) => void
  slideOptions: SlideOptions
  onSlideOptionsChange: (o: SlideOptions) => void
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
}): React.JSX.Element {
  const copyable = !copyHidden && isClipboardTarget(target)
  const isAllowed = (f: TargetFormat): boolean => !allowed || allowed.includes(f)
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
    <div className="card">
      <span className="card__label">Convert to</span>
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
          <span className="pdf-options__note">
            Automatic splits on a rule if the document has one, otherwise on heading 1 (on heading 2 when heading 1 is only the title).
          </span>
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
      <div className="convert-actions">
        <button className="btn btn--primary btn--block" onClick={onConvert} disabled={busy}>
          {busy ? 'Converting…' : 'Convert & Save'}
        </button>
        {copyable && (
          <button className="btn btn--block" onClick={onCopy} disabled={busy}>
            Convert to clipboard
          </button>
        )}
      </div>
    </div>
  )
}
