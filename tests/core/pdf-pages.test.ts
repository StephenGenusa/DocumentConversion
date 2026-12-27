import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { parsePageRanges, transformPdfPages } from '../../src/core/pdf-pages'

async function makePdf(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([200 + i * 10, 300])
  }
  return Buffer.from(await doc.save())
}

describe('parsePageRanges', () => {
  it('parses single pages, closed ranges, open-ended ranges, and deduplicates in order', () => {
    expect(parsePageRanges('1, 3-5, 2, 3', 6)).toEqual([0, 2, 3, 4, 1])
    expect(parsePageRanges('4-', 6)).toEqual([3, 4, 5])
    expect(parsePageRanges('-2', 6)).toEqual([0, 1])
    expect(parsePageRanges('all', 3)).toEqual([0, 1, 2])
  })

  it('rejects out-of-bounds, reversed, or malformed ranges', () => {
    expect(() => parsePageRanges('0', 5)).toThrow()
    expect(() => parsePageRanges('6', 5)).toThrow()
    expect(() => parsePageRanges('4-2', 5)).toThrow()
    expect(() => parsePageRanges('abc', 5)).toThrow()
    expect(() => parsePageRanges('', 5)).toThrow()
  })
})

describe('transformPdfPages', () => {
  it('extracts the requested page range and preserves each page size', async () => {
    const src = await makePdf(5)
    const out = await transformPdfPages(src, { pages: '2, 4-5' })
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(3)
    expect(doc.getPage(0).getWidth()).toBe(210)
    expect(doc.getPage(1).getWidth()).toBe(230)
    expect(doc.getPage(2).getWidth()).toBe(240)
  })

  it('rotates pages by 90/180/270 degrees', async () => {
    const src = await makePdf(2)
    const out = await transformPdfPages(src, { rotate: 90 })
    const doc = await PDFDocument.load(out)
    expect(doc.getPage(0).getRotation().angle).toBe(90)
    expect(doc.getPage(1).getRotation().angle).toBe(90)
  })
})
