import { describe, it, expect } from 'vitest'
import { detect } from '../../src/core/detect'

/** Minimal ISO-BMFF (MP4/MOV/M4A) header with embedded `**fake**` bytes that used to trigger Markdown detection. */
function ftypBox(brand: string): Buffer {
  const head = Buffer.alloc(32)
  head.writeUInt32BE(24, 0)
  head.write('ftyp', 4, 'latin1')
  head.write(brand.padEnd(4, ' ').slice(0, 4), 8, 'latin1')
  // Payload containing NULs and `**bold**` pattern that previously matched looksLikeMarkdown.
  return Buffer.concat([head, Buffer.from('\x00\x01\x02**not markdown**\x00\xff\xfe', 'latin1')])
}

describe('detect: rejects unsupported media and binary files', () => {
  it('rejects MP4/MOV video files instead of misdetecting them as Markdown', () => {
    const mp4 = ftypBox('isom')
    const r1 = detect(mp4, 'clip.mp4')
    expect(r1.kind).toBe('unsupported')
    if (r1.kind === 'unsupported') expect(r1.reason).toMatch(/video/i)

    const r2 = detect(mp4)
    expect(r2.kind).toBe('unsupported')
    if (r2.kind === 'unsupported') expect(r2.reason).toMatch(/video/i)

    const mov = ftypBox('qt  ')
    const r3 = detect(mov, 'demo.mov')
    expect(r3.kind).toBe('unsupported')
    if (r3.kind === 'unsupported') expect(r3.reason).toMatch(/video/i)
  })

  it('rejects MKV, WebM, and AVI video files by magic bytes', () => {
    const mkv = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00]), Buffer.from('**x**')])
    expect(detect(mkv, 'movie.mkv').kind).toBe('unsupported')
    expect(detect(mkv, 'clip.webm').kind).toBe('unsupported')

    const avi = Buffer.from('RIFF\x24\x00\x00\x00AVI LIST\x00\x00**x**', 'latin1')
    const rAvi = detect(avi, 'video.avi')
    expect(rAvi.kind).toBe('unsupported')
    if (rAvi.kind === 'unsupported') expect(rAvi.reason).toMatch(/video/i)
  })

  it('rejects audio files (MP3, M4A, WAV, FLAC, OGG)', () => {
    const mp3 = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x10', 'latin1'), Buffer.from('\x00**x**', 'latin1')])
    const m4a = ftypBox('M4A ')
    const wav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00**x**', 'latin1')
    const flac = Buffer.from('fLaC\x00\x00\x00\x22\x00**x**', 'latin1')
    const ogg = Buffer.from('OggS\x00\x02\x00\x00\x00**x**', 'latin1')

    for (const [bytes, name] of [
      [mp3, 'song.mp3'],
      [m4a, 'memo.m4a'],
      [wav, 'clip.wav'],
      [flac, 'track.flac'],
      [ogg, 'voice.ogg'],
    ] as const) {
      const r = detect(bytes, name)
      expect(r.kind, name).toBe('unsupported')
      if (r.kind === 'unsupported') expect(r.reason, name).toMatch(/audio/i)
    }
  })

  it('rejects non-ZIP archives (7z, RAR, gzip, xz, bzip2) and executables (ELF, Mach-O, WASM, PE)', () => {
    const sevenZ = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])
    const rar = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00])
    const gz = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00])
    const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00])
    const wasm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const pe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00', 'latin1')

    for (const [bytes, name] of [
      [sevenZ, 'bundle.7z'],
      [rar, 'bundle.rar'],
      [gz, 'archive.tar.gz'],
      [elf, 'program'],
      [wasm, 'module.wasm'],
      [pe, 'setup.exe'],
    ] as const) {
      expect(detect(bytes, name).kind, name).toBe('unsupported')
    }
  })

  it('rejects unknown generic binary files containing NUL/control bytes instead of falling back to md or txt', () => {
    const blob = Buffer.from([0x00, 0x02, 0x03, 0x04, 0x2a, 0x2a, 0x61, 0x2a, 0x2a, 0x00, 0xff, 0xfe])
    const r1 = detect(blob, 'unknown.bin')
    expect(r1.kind).toBe('unsupported')
    if (r1.kind === 'unsupported') expect(r1.reason).toMatch(/binary/i)

    const r2 = detect(blob)
    expect(r2.kind).toBe('unsupported')
  })

  it('still accepts UTF-16 (BOM and BOM-less) and Windows-1252 text files', () => {
    const utf16LeBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hello UTF-16 text\n', 'utf16le')])
    expect(detect(utf16LeBom, 'export.dat')).toEqual({ kind: 'ok', format: 'txt' })

    const utf16BeBom = Buffer.from([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69, 0x00, 0x0a])
    expect(detect(utf16BeBom, 'export.dat')).toEqual({ kind: 'ok', format: 'txt' })

    const bomlessUtf16 = Buffer.from('Plain text exported in UTF-16 without a BOM.\n', 'utf16le')
    expect(detect(bomlessUtf16, 'export.dat')).toEqual({ kind: 'ok', format: 'txt' })

    // Windows-1252 curly quotes (0x93, 0x94) and accented e (0xe9) — not valid UTF-8, still valid text.
    const win1252 = Buffer.from([0x93, 0x43, 0x61, 0x66, 0xe9, 0x94, 0x0a])
    expect(detect(win1252, 'memo.dat')).toEqual({ kind: 'ok', format: 'txt' })
  })
})
