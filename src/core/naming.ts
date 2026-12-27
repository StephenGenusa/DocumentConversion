/** GUI batch collision naming: base.ext, base-1.ext, base-2.ext, ... */
export function uniqueName(base: string, ext: string, exists: (name: string) => boolean): string {
  const plain = `${base}${ext}`
  if (!exists(plain)) return plain
  for (let i = 1; ; i++) {
    const candidate = `${base}-${i}${ext}`
    if (!exists(candidate)) return candidate
  }
}

export interface OutputNameVars {
  name: string
  ext: string
  target: string
  index: number
  date?: Date
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .replace(/\.\./g, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
  return cleaned || 'document'
}

/**
 * Format an output filename from a template such as `{name}-{date}.{ext}` or
 * `{name}-{index}`. Always sanitizes path traversal and illegal characters and
 * appends `ext` when the rendered pattern does not already end with it.
 */
export function formatOutputName(template: string, vars: OutputNameVars): string {
  const ext = vars.ext.startsWith('.') ? vars.ext : `.${vars.ext}`
  const extNoDot = ext.slice(1)
  const d = vars.date ?? new Date()
  const isoDate = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  const safeName = sanitizeSegment(vars.name)
  const rendered = (template.trim() || '{name}')
    .replaceAll('{name}', safeName)
    .replaceAll('{target}', sanitizeSegment(vars.target))
    .replaceAll('{ext}', extNoDot)
    .replaceAll('{date}', isoDate)
    .replaceAll('{index}', String(vars.index))
  // Strip any stray slashes or illegal chars from literal template text.
  const file = sanitizeSegment(rendered)
  return file.toLowerCase().endsWith(ext.toLowerCase()) ? file : `${file}${ext}`
}
