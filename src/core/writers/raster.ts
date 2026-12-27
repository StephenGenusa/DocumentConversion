import { createPdfWriter } from './pdf'
import { parsePageRanges } from '../pdf-pages'
import type { ConvertOptions, HubDocument, RenderHtmlToPdf, WritePart, WriteResult } from '../types'

/**
 * Render PDF bytes to PNG or JPEG page images using pdfjs-dist + @napi-rs/canvas.
 * Both packages are already bundled with the app (no external binaries).
 */

export interface RasterizeOptions {
  format: 'png' | 'jpg'
  /** Scale multiplier (default 2 for crisp text, clamped to 0.5–4). */
  scale?: number
  /** Optional 1-based page range string (e.g. "1-3, 5"). */
  pages?: string
}

export interface PdfPreviewResult {
  /** Base64 PNG data URLs (`data:image/png;base64,...`) for each rendered page. */
  pages: string[]
  /** Total pages in the source PDF before applying `maxPages`. */
  totalPages: number
}

/**
 * Render PDF bytes to CSP-safe PNG data-URL page previews (no blob: iframe or
 * PDF viewer plugin required inside Electron).
 */
export async function rasterizePdfPreview(
  pdfBytes: Buffer,
  opts: { maxPages?: number; scale?: number } = {},
): Promise<PdfPreviewResult> {
  const { createCanvas, DOMMatrix, Path2D, ImageData } = await import('@napi-rs/canvas')
  const g = globalThis as Record<string, unknown>
  if (!g.DOMMatrix && DOMMatrix) g.DOMMatrix = DOMMatrix
  if (!g.Path2D && Path2D) g.Path2D = Path2D
  if (!g.ImageData && ImageData) g.ImageData = ImageData

  const { loadPdfjs } = await import('../pdfjs-loader')
  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    isOffscreenCanvasSupported: false,
  }).promise

  const totalPages = doc.numPages
  const count = opts.maxPages ? Math.min(totalPages, Math.max(1, opts.maxPages)) : totalPages
  const scale = Math.min(3, Math.max(0.5, opts.scale ?? 1.5))
  const pages: string[] = []
  try {
    for (let i = 1; i <= count; i++) {
      const page = await doc.getPage(i)
      const viewport = page.getViewport({ scale })
      const width = Math.max(1, Math.ceil(viewport.width))
      const height = Math.max(1, Math.ceil(viewport.height))
      const canvas = createCanvas(width, height)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise
      pages.push(`data:image/png;base64,${Buffer.from(canvas.toBuffer('image/png')).toString('base64')}`)
      page.cleanup()
    }
  } finally {
    await doc.cleanup()
  }
  return { pages, totalPages }
}

export async function rasterizePdfToImages(pdfBytes: Buffer, opts: RasterizeOptions): Promise<WritePart[]> {
  const { createCanvas, DOMMatrix, Path2D, ImageData } = await import('@napi-rs/canvas')
  const g = globalThis as Record<string, unknown>
  if (!g.DOMMatrix && DOMMatrix) g.DOMMatrix = DOMMatrix
  if (!g.Path2D && Path2D) g.Path2D = Path2D
  if (!g.ImageData && ImageData) g.ImageData = ImageData

  const { loadPdfjs } = await import('../pdfjs-loader')
  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    isOffscreenCanvasSupported: false,
  }).promise

  const scale = Math.min(4, Math.max(0.5, opts.scale ?? 2))
  const indices = opts.pages
    ? parsePageRanges(opts.pages, doc.numPages)
    : Array.from({ length: doc.numPages }, (_, i) => i)

  const parts: WritePart[] = []
  try {
    for (let k = 0; k < indices.length; k++) {
      const pageNum = indices[k] + 1
      const page = await doc.getPage(pageNum)
      const viewport = page.getViewport({ scale })
      const width = Math.max(1, Math.ceil(viewport.width))
      const height = Math.max(1, Math.ceil(viewport.height))
      const canvas = createCanvas(width, height)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise
      const bytes =
        opts.format === 'jpg'
          ? Buffer.from(canvas.toBuffer('image/jpeg', 90))
          : Buffer.from(canvas.toBuffer('image/png'))
      parts.push({
        suffix: indices.length === 1 ? '' : `.page-${k + 1}`,
        bytes,
      })
      page.cleanup()
    }
  } finally {
    await doc.cleanup()
  }
  return parts
}

export function createRasterWriter(render: RenderHtmlToPdf, format: 'png' | 'jpg') {
  const writePdf = createPdfWriter(render)
  return async (doc: HubDocument, opts?: ConvertOptions): Promise<WriteResult> => {
    const pdf = await writePdf(doc, opts)
    const parts = await rasterizePdfToImages(pdf, {
      format,
      scale: opts?.pdf?.scale ? Math.max(1, Math.min(3, opts.pdf.scale * 2)) : 2,
      pages: opts?.pdf?.pages,
    })
    return { parts }
  }
}
