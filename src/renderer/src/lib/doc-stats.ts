export interface DocStats {
  words: number
  chars: number
  readingMinutes: number
  tables: number
  diagrams: number
  formulas: number
  images: number
}

const DIAGRAM_CLASS_RE = /<code\b[^>]*\bclass="[^"]*\blanguage-(?:mermaid|dot|graphviz)\b/gi
const MATH_BLOCK_RE = /<code\b[^>]*\bclass="[^"]*\blanguage-math\b/gi
const MATH_INLINE_RE = /<span\b[^>]*\bclass="[^"]*\bmath-(?:inline|display)\b/gi
const TABLE_RE = /<table\b/gi
const IMG_RE = /<img\b/gi

/**
 * Compute lightweight document statistics from hub/editor HTML for the
 * editor's footer bar.
 */
export function computeDocStats(html: string): DocStats {
  if (!html) {
    return { words: 0, chars: 0, readingMinutes: 0, tables: 0, diagrams: 0, formulas: 0, images: 0 }
  }
  const diagrams = html.match(DIAGRAM_CLASS_RE)?.length ?? 0
  const formulas = (html.match(MATH_BLOCK_RE)?.length ?? 0) + (html.match(MATH_INLINE_RE)?.length ?? 0)
  const tables = html.match(TABLE_RE)?.length ?? 0
  const images = html.match(IMG_RE)?.length ?? 0

  // Strip diagram/math source blocks before counting prose words so syntax doesn't inflate reading time.
  const proseHtml = html
    .replace(/<pre\b[^>]*>\s*<code\b[^>]*\bclass="[^"]*\blanguage-(?:mermaid|dot|graphviz|math)\b[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[#\w]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const words = proseHtml ? proseHtml.split(' ').length : 0
  const chars = proseHtml.length
  const readingMinutes = words > 0 ? Math.max(1, Math.round(words / 220)) : 0

  return { words, chars, readingMinutes, tables, diagrams, formulas, images }
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** Format non-zero document statistics into compact status bar items. */
export function formatDocStats(stats: DocStats): string[] {
  const parts: string[] = [plural(stats.words, 'word', 'words')]
  if (stats.readingMinutes > 0) parts.push(`${stats.readingMinutes} min read`)
  if (stats.diagrams > 0) parts.push(plural(stats.diagrams, 'diagram', 'diagrams'))
  if (stats.formulas > 0) parts.push(plural(stats.formulas, 'formula', 'formulas'))
  if (stats.tables > 0) parts.push(plural(stats.tables, 'table', 'tables'))
  if (stats.images > 0) parts.push(plural(stats.images, 'image', 'images'))
  return parts
}
