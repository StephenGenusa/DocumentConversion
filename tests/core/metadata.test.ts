import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { readMarkdown } from '../../src/core/readers/md'
import { readHtml } from '../../src/core/readers/html'
import { readEpub } from '../../src/core/readers/epub'
import { writeEpub } from '../../src/core/writers/epub'
import { writeAzw3 } from '../../src/core/writers/azw3'
import { createAzw4Writer } from '../../src/core/writers/azw4'
import { writeHtml } from '../../src/core/writers/html'
import { applyMetadata } from '../../src/core/metadata'

describe('document metadata extraction', () => {
  it('reads title, author, date, lang, and subject from Markdown YAML front matter', async () => {
    const md = [
      '---',
      'title: Field Report',
      'author: Ada Lovelace',
      'date: 2026-12-27',
      'lang: fr',
      'subject: Analytical Engine',
      '---',
      '',
      'Hello world.',
    ].join('\n')
    const doc = await readMarkdown({ bytes: Buffer.from(md, 'utf8'), filename: 'report.md' })
    expect(doc.title).toBe('Field Report')
    expect(doc.author).toBe('Ada Lovelace')
    expect(doc.date).toBe('2026-12-27')
    expect(doc.docLanguage).toBe('fr')
    expect(doc.subject).toBe('Analytical Engine')
  })

  it('reads lang, author, and description from HTML documents', async () => {
    const html =
      '<!doctype html><html lang="de"><head><title>Handbuch</title>' +
      '<meta name="author" content="Grace Hopper">' +
      '<meta name="description" content="Compiler notes">' +
      '<meta name="date" content="2026-01-15">' +
      '</head><body><p>Text.</p></body></html>'
    const doc = await readHtml({ bytes: Buffer.from(html, 'utf8'), filename: 'index.html' })
    expect(doc.title).toBe('Handbuch')
    expect(doc.author).toBe('Grace Hopper')
    expect(doc.docLanguage).toBe('de')
    expect(doc.subject).toBe('Compiler notes')
    expect(doc.date).toBe('2026-01-15')
  })

  it('round-trips title, author, language, subject, and date through EPUB', async () => {
    const epub = await writeEpub({
      html: '<h1>Chapter 1</h1><p>Body text.</p>',
      title: 'Voyage',
      author: 'Jules Verne',
      docLanguage: 'fr',
      subject: 'Adventure',
      date: '1870-01-01',
    })
    const zip = await JSZip.loadAsync(epub)
    const opf = await zip.files['OEBPS/content.opf'].async('string')
    expect(opf).toContain('<dc:title>Voyage</dc:title>')
    expect(opf).toContain('<dc:creator>Jules Verne</dc:creator>')
    expect(opf).toContain('<dc:language>fr</dc:language>')
    expect(opf).toContain('<dc:subject>Adventure</dc:subject>')
    expect(opf).toContain('<dc:date>1870-01-01</dc:date>')
    const ch = await zip.files['OEBPS/ch001.xhtml'].async('string')
    expect(ch).toContain('xml:lang="fr"')

    const back = await readEpub({ bytes: epub, filename: 'voyage.epub' })
    expect(back.title).toBe('Voyage')
    expect(back.author).toBe('Jules Verne')
    expect(back.docLanguage).toBe('fr')
    expect(back.subject).toBe('Adventure')
    expect(back.date).toBe('1870-01-01')
  })

  it('writes author and docLanguage into AZW3 and AZW4 EXTH headers', async () => {
    const doc = {
      html: '<h1>Ch</h1><p>Body.</p>',
      title: 'Guide',
      author: 'Linus',
      docLanguage: 'es',
      subject: 'Systems',
      date: '2026-05-01',
    }
    const azw3 = await writeAzw3(doc)
    expect(azw3.includes(Buffer.from('Linus', 'utf8'))).toBe(true)
    expect(azw3.includes(Buffer.from('Systems', 'utf8'))).toBe(true)
    expect(azw3.includes(Buffer.from('2026-05-01', 'utf8'))).toBe(true)
    expect(azw3.includes(Buffer.from('Unknown', 'utf8'))).toBe(false)

    const azw4Writer = createAzw4Writer(async () => Buffer.from('%PDF-1.4\n%%EOF', 'latin1'))
    const azw4 = await azw4Writer(doc)
    expect(azw4.includes(Buffer.from('Linus', 'utf8'))).toBe(true)
    expect(azw4.includes(Buffer.from('Systems', 'utf8'))).toBe(true)
    expect(azw4.includes(Buffer.from('Unknown', 'utf8'))).toBe(false)
  })

  it('writes html lang and meta tags and lets overrides win', async () => {
    const base = { html: '<p>Hi</p>', title: 'Orig', author: 'A', docLanguage: 'en' }
    const merged = applyMetadata(base, { title: 'New', author: 'B', language: 'de', subject: 'Topic' })
    const out = (await writeHtml(merged)).toString('utf8')
    expect(out).toContain('<html lang="de">')
    expect(out).toContain('<title>New</title>')
    expect(out).toContain('<meta name="author" content="B">')
    expect(out).toContain('<meta name="description" content="Topic">')
  })
})
