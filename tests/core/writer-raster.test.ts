import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { rasterizePdfToImages, rasterizePdfPreview } from '../../src/core/writers/raster'

async function makePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([200, 150])
    p.drawText(`Page ${i + 1}`, { x: 20, y: 100, size: 18 })
  }
  return Buffer.from(await doc.save())
}

describe('rasterizePdfToImages', () => {
  it('renders a multi-page PDF to PNG parts with valid PNG headers', async () => {
    const pdf = await makePdf(2)
    const parts = await rasterizePdfToImages(pdf, { format: 'png', scale: 1 })
    expect(parts).toHaveLength(2)
    expect(parts[0].suffix).toBe('.page-1')
    expect(parts[1].suffix).toBe('.page-2')
    for (const part of parts) {
      expect(part.bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    }
  })

  it('renders a single-page PDF (or page range) to a single JPEG part', async () => {
    const pdf = await makePdf(3)
    const parts = await rasterizePdfToImages(pdf, { format: 'jpg', scale: 1, pages: '2' })
    expect(parts).toHaveLength(1)
    expect(parts[0].suffix).toBe('')
    expect(parts[0].bytes[0]).toBe(0xff)
    expect(parts[0].bytes[1]).toBe(0xd8)
    expect(parts[0].bytes[2]).toBe(0xff)
  })

  it('caps preview pages via maxPages and reports totalPages', async () => {
    const pdf = await makePdf(5)
    const res = await rasterizePdfPreview(pdf, { maxPages: 2, scale: 1 })
    expect(res.totalPages).toBe(5)
    expect(res.pages).toHaveLength(2)
    for (const dataUrl of res.pages) {
      expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    }
  })
})
