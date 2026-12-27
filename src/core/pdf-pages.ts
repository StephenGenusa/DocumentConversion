import { PDFDocument, degrees } from 'pdf-lib'
import { ConversionError } from './errors'

/**
 * Parse a 1-based page range specification (e.g. `"1-3, 5, 8-"`) into
 * deduplicated 0-based page indices preserving the requested order.
 */
export function parsePageRanges(spec: string, totalPages: number): number[] {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    throw new ConversionError('read-failed', 'PDF has no pages')
  }
  const trimmed = spec.trim()
  if (!trimmed) throw new ConversionError('read-failed', 'Page range cannot be empty')
  if (trimmed.toLowerCase() === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i)
  }

  const out: number[] = []
  const seen = new Set<number>()
  const add = (page1: number): void => {
    if (page1 < 1 || page1 > totalPages) {
      throw new ConversionError('read-failed', `Page ${page1} is out of range (document has ${totalPages} pages)`)
    }
    const idx = page1 - 1
    if (!seen.has(idx)) {
      seen.add(idx)
      out.push(idx)
    }
  }

  for (const part of trimmed.split(',')) {
    const token = part.trim()
    if (!token) continue
    const range = /^(\d*)-(\d*)$/.exec(token)
    if (range) {
      const [, startRaw, endRaw] = range
      if (!startRaw && !endRaw) {
        throw new ConversionError('read-failed', `Invalid page range "${token}"`)
      }
      const start = startRaw ? Number(startRaw) : 1
      const end = endRaw ? Number(endRaw) : totalPages
      if (start < 1 || end < 1 || start > end || end > totalPages) {
        throw new ConversionError(
          'read-failed',
          `Invalid page range "${token}" (document has ${totalPages} pages)`,
        )
      }
      for (let p = start; p <= end; p++) add(p)
      continue
    }
    if (/^\d+$/.test(token)) {
      add(Number(token))
      continue
    }
    throw new ConversionError('read-failed', `Invalid page range "${token}"`)
  }

  if (out.length === 0) throw new ConversionError('read-failed', 'Page range selected no pages')
  return out
}

export interface PdfPageTransformOptions {
  /** 1-based range string like "1-3, 5". */
  pages?: string
  /** Rotation delta in degrees (0, 90, 180, or 270). */
  rotate?: 0 | 90 | 180 | 270
}

/** Return a new PDF containing only the selected pages, rotated if requested. */
export async function transformPdfPages(bytes: Buffer, opts: PdfPageTransformOptions): Promise<Buffer> {
  if (!opts.pages && !opts.rotate) return bytes
  const src = await PDFDocument.load(bytes, { ignoreEncryption: false })
  const total = src.getPageCount()
  const indices = opts.pages ? parsePageRanges(opts.pages, total) : src.getPageIndices()
  const out = await PDFDocument.create()
  const copied = await out.copyPages(src, indices)
  for (const page of copied) {
    if (opts.rotate) {
      const current = page.getRotation().angle
      page.setRotation(degrees((current + opts.rotate) % 360))
    }
    out.addPage(page)
  }
  return Buffer.from(await out.save())
}
