import JSZip from 'jszip'
import { createHash } from 'node:crypto'
import { parseDocument } from 'htmlparser2'
import { Element, Text, type AnyNode } from 'domhandler'
import { footnotesForOutput } from '../footnotes'
import { safeDocLang } from '../metadata'
import type { HubDocument } from '../types'

/**
 * Pure OpenDocument Text (`.odt`) writer.
 *
 * Writes `mimetype` first and uncompressed (STORE), matching the ODF 1.2/1.3
 * package spec, along with `META-INF/manifest.xml`, `styles.xml`, `meta.xml`,
 * `content.xml`, and extracted `Pictures/*` media. Designed to round-trip
 * cleanly through `src/core/readers/odt.ts`.
 */

const ODT_MIME = 'application/vnd.oasis.opendocument.text'

const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
}

interface MediaEntry {
  path: string
  mime: string
  bytes: Buffer
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function serializeInline(nodes: AnyNode[], media: Map<string, MediaEntry>): string {
  let out = ''
  for (const node of nodes) {
    if (node instanceof Text) {
      out += escapeXml(node.data)
      continue
    }
    if (!(node instanceof Element)) continue
    const tag = node.name.toLowerCase()
    const inner = serializeInline(node.children, media)
    switch (tag) {
      case 'strong':
      case 'b':
        out += `<text:span text:style-name="Strong">${inner}</text:span>`
        break
      case 'em':
      case 'i':
        out += `<text:span text:style-name="Emphasis">${inner}</text:span>`
        break
      case 'u':
        out += `<text:span text:style-name="Underline">${inner}</text:span>`
        break
      case 's':
      case 'del':
      case 'strike':
        out += `<text:span text:style-name="Strike">${inner}</text:span>`
        break
      case 'code':
        out += `<text:span text:style-name="Code">${inner}</text:span>`
        break
      case 'sup':
        out += `<text:span text:style-name="Sup">${inner}</text:span>`
        break
      case 'sub':
        out += `<text:span text:style-name="Sub">${inner}</text:span>`
        break
      case 'br':
        out += '<text:line-break/>'
        break
      case 'a': {
        const href = node.attribs.href ?? ''
        if (href) {
          out += `<text:a xlink:type="simple" xlink:href="${escapeXml(href)}">${inner || escapeXml(href)}</text:a>`
        } else {
          out += inner
        }
        break
      }
      case 'img': {
        const src = node.attribs.src ?? ''
        const m = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(src)
        if (m) {
          const mime = m[1].toLowerCase()
          const ext = IMAGE_EXT[mime]
          if (ext) {
            const bytes = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
            const hash = createHash('sha1').update(bytes).digest('hex')
            let entry = media.get(hash)
            if (!entry) {
              entry = { path: `Pictures/img${String(media.size + 1).padStart(3, '0')}.${ext}`, mime, bytes }
              media.set(hash, entry)
            }
            const alt = node.attribs.alt?.trim()
            const desc = alt ? `<svg:desc>${escapeXml(alt)}</svg:desc>` : ''
            out += `<draw:frame draw:style-name="fr1" text:anchor-type="as-char"><draw:image xlink:href="${escapeXml(entry.path)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${desc}</draw:frame>`
            break
          }
        }
        const alt = node.attribs.alt?.trim()
        if (alt) out += escapeXml(`[${alt}]`)
        break
      }
      default:
        out += inner
        break
    }
  }
  return out
}

function serializeBlocks(nodes: AnyNode[], media: Map<string, MediaEntry>, tableIndex = { n: 0 }): string {
  const parts: string[] = []
  let inlineRun: AnyNode[] = []

  const flushInline = (): void => {
    if (inlineRun.length === 0) return
    const text = serializeInline(inlineRun, media)
    if (text.trim()) parts.push(`<text:p text:style-name="Standard">${text}</text:p>`)
    inlineRun = []
  }

  for (const node of nodes) {
    if (node instanceof Text) {
      if (node.data.trim()) inlineRun.push(node)
      continue
    }
    if (!(node instanceof Element)) continue
    const tag = node.name.toLowerCase()
    if (/^h([1-6])$/.test(tag)) {
      flushInline()
      const level = tag[1]
      parts.push(`<text:h text:style-name="Heading_${level}" text:outline-level="${level}">${serializeInline(node.children, media)}</text:h>`)
    } else if (tag === 'p') {
      flushInline()
      parts.push(`<text:p text:style-name="Standard">${serializeInline(node.children, media)}</text:p>`)
    } else if (tag === 'pre') {
      flushInline()
      const raw = node.children.map(extractPlain).join('').replace(/\r\n?/g, '\n')
      const lines = raw.split('\n')
      for (const line of lines) {
        parts.push(`<text:p text:style-name="Preformatted">${escapeXml(line)}</text:p>`)
      }
    } else if (tag === 'blockquote') {
      flushInline()
      parts.push(serializeBlocks(node.children, media, tableIndex))
    } else if (tag === 'ul' || tag === 'ol') {
      flushInline()
      const listStyle = tag === 'ol' ? 'NumberedList' : 'BulletList'
      const items = node.children
        .filter((c): c is Element => c instanceof Element && c.name.toLowerCase() === 'li')
        .map((li) => {
          const hasBlock = li.children.some(
            (c) => c instanceof Element && /^(p|ul|ol|table|pre|blockquote|h[1-6])$/.test(c.name.toLowerCase()),
          )
          const body = hasBlock
            ? serializeBlocks(li.children, media, tableIndex)
            : `<text:p text:style-name="Standard">${serializeInline(li.children, media)}</text:p>`
          return `<text:list-item>${body}</text:list-item>`
        })
        .join('')
      parts.push(`<text:list text:style-name="${listStyle}">${items}</text:list>`)
    } else if (tag === 'dl') {
      flushInline()
      for (const child of node.children) {
        if (!(child instanceof Element)) continue
        const ctag = child.name.toLowerCase()
        if (ctag === 'dt') {
          parts.push(`<text:p text:style-name="Standard"><text:span text:style-name="Strong">${serializeInline(child.children, media)}</text:span></text:p>`)
        } else if (ctag === 'dd') {
          parts.push(serializeBlocks(child.children, media, tableIndex))
        }
      }
    } else if (tag === 'table') {
      flushInline()
      parts.push(serializeTable(node, media, tableIndex))
    } else if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main' || tag === 'nav') {
      flushInline()
      parts.push(serializeBlocks(node.children, media, tableIndex))
    } else if (tag === 'hr') {
      flushInline()
      parts.push('<text:p text:style-name="Rule"/>')
    } else {
      inlineRun.push(node)
    }
  }
  flushInline()
  return parts.join('\n')
}

function extractPlain(node: AnyNode): string {
  if (node instanceof Text) return node.data
  if (node instanceof Element) return node.children.map(extractPlain).join('')
  return ''
}

function serializeTable(table: Element, media: Map<string, MediaEntry>, tableIndex: { n: number }): string {
  const name = `Table${++tableIndex.n}`
  const headerRows: Element[] = []
  const bodyRows: Element[] = []
  const collectRows = (container: Element, into: Element[]): void => {
    for (const child of container.children) {
      if (!(child instanceof Element)) continue
      const ctag = child.name.toLowerCase()
      if (ctag === 'tr') into.push(child)
      else if (ctag === 'thead') collectRows(child, headerRows)
      else if (ctag === 'tbody' || ctag === 'tfoot') collectRows(child, bodyRows)
    }
  }
  collectRows(table, bodyRows)
  const colCount = Math.max(
    1,
    ...[...headerRows, ...bodyRows].map(
      (r) => r.children.filter((c) => c instanceof Element && /^(td|th)$/.test(c.name.toLowerCase())).length,
    ),
  )
  const cols = `<table:table-column table:number-columns-repeated="${colCount}"/>`
  const renderRow = (tr: Element): string => {
    const cells = tr.children
      .filter((c): c is Element => c instanceof Element && /^(td|th)$/.test(c.name.toLowerCase()))
      .map((cell) => {
        const hasBlock = cell.children.some(
          (c) => c instanceof Element && /^(p|table|ul|ol|pre|h[1-6])$/.test(c.name.toLowerCase()),
        )
        const content = hasBlock
          ? serializeBlocks(cell.children, media, tableIndex)
          : `<text:p text:style-name="Standard">${serializeInline(cell.children, media)}</text:p>`
        return `<table:table-cell office:value-type="string">${content}</table:table-cell>`
      })
      .join('')
    return `<table:table-row>${cells}</table:table-row>`
  }
  const head = headerRows.length > 0 ? `<table:table-header-rows>${headerRows.map(renderRow).join('')}</table:table-header-rows>` : ''
  const body = bodyRows.map(renderRow).join('')
  return `<table:table table:name="${name}">${cols}${head}${body}</table:table>`
}

function manifestXml(media: MediaEntry[]): string {
  const entries = [
    `<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${ODT_MIME}"/>`,
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>',
    '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>',
    '<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>',
    ...media.map(
      (m) => `<manifest:file-entry manifest:full-path="${escapeXml(m.path)}" manifest:media-type="${escapeXml(m.mime)}"/>`,
    ),
  ].join('\n  ')
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  ${entries}
</manifest:manifest>`
}

function metaXml(doc: HubDocument): string {
  const title = doc.title?.trim() || 'Document'
  const lang = safeDocLang(doc.docLanguage)
  const items = [
    `<dc:title>${escapeXml(title)}</dc:title>`,
    `<dc:language>${escapeXml(lang)}</dc:language>`,
  ]
  if (doc.author?.trim()) items.push(`<dc:creator>${escapeXml(doc.author.trim())}</dc:creator>`)
  if (doc.subject?.trim()) items.push(`<dc:subject>${escapeXml(doc.subject.trim())}</dc:subject>`)
  if (doc.date?.trim()) items.push(`<dc:date>${escapeXml(doc.date.trim())}</dc:date>`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2">
  <office:meta>
    ${items.join('\n    ')}
  </office:meta>
</office:document-meta>`
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.2">
  <office:styles>
    <style:style style:name="Standard" style:family="paragraph" style:class="text"/>
    <style:style style:name="Heading_1" style:family="paragraph" style:default-outline-level="1"><style:text-properties fo:font-size="18pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Heading_2" style:family="paragraph" style:default-outline-level="2"><style:text-properties fo:font-size="15pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Heading_3" style:family="paragraph" style:default-outline-level="3"><style:text-properties fo:font-size="13pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Preformatted" style:family="paragraph"><style:text-properties style:font-name="monospace" fo:font-size="9pt"/></style:style>
    <style:style style:name="Strong" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
    <style:style style:name="Emphasis" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
    <style:style style:name="Underline" style:family="text"><style:text-properties style:text-underline-style="solid"/></style:style>
    <style:style style:name="Strike" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>
    <style:style style:name="Code" style:family="text"><style:text-properties style:font-name="monospace"/></style:style>
    <style:style style:name="Sup" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>
    <style:style style:name="Sub" style:family="text"><style:text-properties style:text-position="sub 58%"/></style:style>
    <text:list-style style:name="BulletList"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/></text:list-style>
    <text:list-style style:name="NumberedList"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style>
  </office:styles>
</office:document-styles>`

export async function writeOdt(doc: HubDocument): Promise<Buffer> {
  const html = footnotesForOutput(doc.html, 'plain')
  const dom = parseDocument(html, { decodeEntities: true })
  const media = new Map<string, MediaEntry>()
  const body = serializeBlocks(dom.children, media)
  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.2">
  <office:body>
    <office:text>
${body}
    </office:text>
  </office:body>
</office:document-content>`

  const zip = new JSZip()
  // ODF requires `mimetype` first and uncompressed (STORE).
  zip.file('mimetype', ODT_MIME, { compression: 'STORE' })
  zip.file('META-INF/manifest.xml', manifestXml([...media.values()]))
  zip.file('styles.xml', STYLES_XML)
  zip.file('meta.xml', metaXml(doc))
  zip.file('content.xml', contentXml)
  for (const m of media.values()) zip.file(m.path, m.bytes)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) as Promise<Buffer>
}
