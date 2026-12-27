import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { writeOdt } from '../../src/core/writers/odt'
import { readOdt } from '../../src/core/readers/odt'

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('writeOdt', () => {
  it('writes mimetype first and uncompressed with valid ODT package files', async () => {
    const bytes = await writeOdt({
      html: '<h1>Title</h1><p>Body text.</p>',
      title: 'My ODT',
      author: 'Alex',
    })
    expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    expect(bytes.readUInt16LE(8)).toBe(0)
    const nameLen = bytes.readUInt16LE(26)
    const extraLen = bytes.readUInt16LE(28)
    expect(bytes.subarray(30, 30 + nameLen).toString('latin1')).toBe('mimetype')
    const start = 30 + nameLen + extraLen
    const expectedMime = 'application/vnd.oasis.opendocument.text'
    expect(bytes.subarray(start, start + expectedMime.length).toString('latin1')).toBe(expectedMime)

    const zip = await JSZip.loadAsync(bytes)
    expect(zip.files['META-INF/manifest.xml']).toBeDefined()
    expect(zip.files['content.xml']).toBeDefined()
    expect(zip.files['styles.xml']).toBeDefined()
    expect(zip.files['meta.xml']).toBeDefined()
    const meta = await zip.files['meta.xml'].async('string')
    expect(meta).toContain('<dc:title>My ODT</dc:title>')
    expect(meta).toContain('<dc:creator>Alex</dc:creator>')
  })

  it('round-trips headings, inline formatting, lists, tables, and links through readOdt', async () => {
    const html =
      '<h1>Chapter One</h1>' +
      '<p>Hello <strong>bold</strong> and <em>italic</em> with <a href="https://example.com">link</a>.</p>' +
      '<ul><li>Alpha</li><li>Beta</li></ul>' +
      '<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table>' +
      `<p><img src="data:image/png;base64,${PNG_B64}" alt="dot"></p>`
    const bytes = await writeOdt({ html, title: 'Round Trip' })
    const zip = await JSZip.loadAsync(bytes)
    expect(Object.keys(zip.files).some((k) => k.startsWith('Pictures/') && k.endsWith('.png'))).toBe(true)
    const contentXml = await zip.files['content.xml'].async('string')
    expect(contentXml).toContain('xlink:href="https://example.com"')

    const back = await readOdt({ bytes, filename: 'roundtrip.odt' })
    expect(back.html).toContain('Chapter One')
    expect(back.html).toContain('bold')
    expect(back.html).toContain('italic')
    expect(back.html).toContain('link')
    expect(back.html).toContain('Alpha')
    expect(back.html).toContain('Beta')
    expect(back.html).toContain('<table')
    expect(back.html).toContain('Name')
    expect(back.html).toContain('Value')
  })
})
