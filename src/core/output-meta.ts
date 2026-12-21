import type { TargetFormat, WritePart } from './types'

export interface OutputMeta {
  /** Total written size in bytes across all output parts. */
  bytes: number
  /** Page count for PDF / Kindle Print Replica outputs when detectable. */
  pages?: number
  /** Slide count for reveal.js presentations. */
  slides?: number
}

/** Human-readable file size (e.g. "512 B", "14.2 KB", "284 KB", "2.5 MB"). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return value < 100 ? `${value.toFixed(1)} ${units[unit]}` : `${Math.round(value)} ${units[unit]}`
}

/** Fast, dependency-free PDF page count from the root /Pages /Count entry (or /Type /Page fallback). */
function countPdfPages(buf: Buffer): number | undefined {
  const latin = buf.toString('latin1')
  let maxCount = 0
  for (const m of latin.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,200}?\/Count\s+(\d+)/g)) {
    const n = parseInt(m[1], 10)
    if (n > maxCount) maxCount = n
  }
  if (maxCount > 0) return maxCount
  const leafCount = latin.match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0
  return leafCount > 0 ? leafCount : undefined
}

/** Count slide `<section>` elements in a reveal.js deck. */
function countSlides(buf: Buffer): number | undefined {
  const html = buf.toString('utf8')
  const count = html.match(/<section\b/gi)?.length ?? 0
  return count > 0 ? count : undefined
}

/** Compute concise output summary metadata from written conversion parts. */
export function outputMeta(target: TargetFormat, parts: readonly WritePart[]): OutputMeta {
  const bytes = parts.reduce((sum, p) => sum + p.bytes.length, 0)
  const meta: OutputMeta = { bytes }
  if ((target === 'pdf' || target === 'azw4') && parts[0]) {
    const pages = countPdfPages(parts[0].bytes)
    if (pages !== undefined) meta.pages = pages
  } else if (target === 'revealjs' && parts[0]) {
    const slides = countSlides(parts[0].bytes)
    if (slides !== undefined) meta.slides = slides
  }
  return meta
}
