// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { DragEvent } from 'react'
import { createIntake } from '../../src/renderer/src/lib/intake'

describe('intake: header-first check for large dropped files', () => {
  const api = {
    detect: vi.fn(),
    fileHandle: vi.fn(async () => 'handle-1'),
    dirForFile: vi.fn(() => '/tmp'),
  }

  beforeEach(() => {
    api.detect.mockReset()
    api.fileHandle.mockClear()
    api.dirForFile.mockClear()
    ;(window as unknown as { api: typeof api }).api = api
  })

  it('rejects a large unsupported MP4 by sniffing only the header slice without reading the full file', async () => {
    const fullRead = vi.fn(async () => new ArrayBuffer(200_000))
    const headBytes = new Uint8Array(65_536)
    headBytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0)

    const fakeFile = {
      name: 'recording.mp4',
      size: 200_000,
      arrayBuffer: fullRead,
      slice: vi.fn((start?: number, end?: number) => ({
        arrayBuffer: async () => headBytes.slice(start ?? 0, end ?? headBytes.length).buffer,
      })),
    } as unknown as File

    api.detect.mockResolvedValueOnce({ kind: 'unsupported', reason: 'Video files (.mp4) are not supported' })

    const onLoaded = vi.fn()
    const onNotice = vi.fn()
    const intake = createIntake({
      onLoaded,
      onClipboard: vi.fn(),
      onUrl: vi.fn(),
      onNotice,
    })

    await intake.onDrop({
      preventDefault: vi.fn(),
      dataTransfer: { files: [fakeFile] },
    } as unknown as DragEvent)

    expect(api.detect).toHaveBeenCalledTimes(1)
    expect(fullRead).not.toHaveBeenCalled()
    expect(onLoaded).not.toHaveBeenCalled()
    expect(onNotice).toHaveBeenCalledWith('recording.mp4: Video files (.mp4) are not supported')
  })
})
