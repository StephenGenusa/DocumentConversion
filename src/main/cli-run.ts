import { existsSync, statSync } from 'fs'
import { readFile, writeFile, mkdir } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { app } from 'electron'
import { parseArgs, USAGE, checkFlagScope, type CliRequest } from '../cli/args'
import { formatCliError, formatCliNote, formatCliSummary, useColor } from '../cli/format'
import { cliConvertOptions } from '../cli/options'
import { DEFAULT_SETTINGS, type Settings } from '../core/settings'
import { readSettingsFile, SETTINGS_FILE } from './settings'
import { installedCodes } from './ocr-packs'
import { mergeToTarget, runConversion } from './conversion'
import { detect } from '../core/detect'
import { allowedTargets } from '../core/target-validity'
import { expandZipArchive } from '../core/zip-expand'
import { resolveOutPath } from '../cli/out-path'
import { EXTENSIONS, type SourceFormat, type WritePart } from '../core/types'
import { protectFile, isProtected } from './protected-files'

/**
 * The settings a run starts from (settings spec 5.7): the built-in defaults,
 * or the file `--settings` names - `app` for the one the window saves, in
 * userData (index.ts pins that to the app's own folder in every launch mode).
 * Read only: the file is never written, and never renamed even when it is
 * bad. Without `--settings`, nothing on disk is read, so a script gives the
 * same result on every machine.
 *
 * A file that can't be read or isn't settings is a usage error (exit 2): the
 * run would otherwise quietly use other settings than asked. `app` with no
 * file yet means the app has saved nothing: the defaults, with a note. A bad
 * value costs only itself (the schema's rule), with a note.
 */
function cliSettings(req: CliRequest): { settings: Readonly<Settings> } | { error: string } {
  if (req.settings === undefined) return { settings: DEFAULT_SETTINGS }
  const fromApp = req.settings === 'app'
  const path = fromApp ? join(app.getPath('userData'), SETTINGS_FILE) : resolve(req.settings)
  const name = fromApp ? `the app's settings (${path})` : path
  if (fromApp && !existsSync(path)) {
    console.error(`NOTE settings: the app has no saved settings yet (${path}); the defaults are used.`)
    return { settings: DEFAULT_SETTINGS }
  }
  const file = readSettingsFile(path)
  if (!file.ok) return { error: `--settings: ${name}: ${file.message}` }
  for (const problem of file.problems) console.error(`NOTE settings: ${problem.key}: ${problem.message}.`)
  return { settings: file.settings }
}

interface LoadedInputFile {
  path: string
  /** Only archive entries carry bytes; real files are re-read when converted. */
  bytes?: Buffer
  source: SourceFormat
}


/**
 * Headless `convert` runner (spec F9). Overwrites by default (deterministic
 * paths for scripts — pandoc precedent); --no-clobber fails instead.
 * Exit codes: 0 all succeeded, 1 any failed, 2 bad usage.
 */
export async function runCli(argv: string[]): Promise<number> {
  // Without this, any non-`convert` argv fell through to the GUI and hung a
  // console (and CI) forever instead of printing usage.
  if (argv.some((a) => a === '--help' || a === '-h' || a === 'help')) {
    console.log(USAGE)
    return 0
  }
  if (argv.some((a) => a === '--version' || a === '-v')) {
    console.log(app.getVersion())
    return 0
  }
  const parsed = parseArgs(argv)
  if (parsed.kind === 'usage') {
    console.error(parsed.message)
    return 2
  }
  const req = parsed.req
  const loadedSettings = cliSettings(req)
  if ('error' in loadedSettings) {
    console.error(`${loadedSettings.error}\n\n${USAGE}`)
    return 2
  }
  const built = cliConvertOptions(loadedSettings.settings, req, (code) => installedCodes().some((c) => c.code === code))
  if (built.kind === 'usage') {
    console.error(`${built.message}\n\n${USAGE}`)
    return 2
  }
  const color = useColor(Boolean(process.stderr.isTTY))
  const startedAt = Date.now()
  let writtenFiles = 0
  let writtenBytes = 0
  for (const note of built.notes) console.error(formatCliNote('settings', note, color))
  const opts = built.options

  let failed = 0

  /** Advice on stderr as `NOTE <name>: …`, with the flags to try when there are some. */
  const noteFor =
    (name: string) =>
    (_kind: string, message: string, suggestion?: { pageSize: string; landscape: boolean }): void => {
      const flags = suggestion
        ? ` Try: --page ${suggestion.pageSize} --orientation ${suggestion.landscape ? 'landscape' : 'portrait'}`
        : ''
      // Some advice already ends its sentence; don't print "..".
      console.error(formatCliNote(name, `${message}${/[.!?]$/.test(message) ? '' : '.'}${flags}`, color))
    }

  /**
   * Resolve inputs to a work list WITHOUT holding their bytes: reading all of
   * them up front meant a 94 MB corpus peaked at 2 GB (4 GB to docx). Only
   * archive entries, which have no path of their own, keep their buffer.
   */
  const loaded: LoadedInputFile[] = []
  for (const input of req.inputs) {
    try {
      const bytes = await readFile(input)
      // An input, or the archive it came out of, is never written over.
      protectFile(input)
      if (req.from) {
        loaded.push({ path: input, source: req.from })
        continue
      }
      const det = detect(bytes, basename(input))
      if (det.kind === 'unsupported') throw new Error(det.reason)
      if (det.kind === 'archive') {
        // A zip contributes its convertible entries as separate inputs.
        for (const entry of await expandZipArchive(bytes)) {
          const entryDet = detect(entry.bytes, entry.filename)
          if (entryDet.kind !== 'ok') continue
          loaded.push({ path: entry.filename, bytes: entry.bytes, source: entryDet.format })
        }
        continue
      }
      loaded.push({ path: input, source: det.format })
    } catch (err) {
      console.error(formatCliError(`${input}: ${(err as Error).message}`, color))
      failed++
    }
  }
  if (loaded.length === 0) return 1

  // A strict flag that no target or input here can use is a usage error.
  const misplaced = checkFlagScope(argv, req.to, loaded.map((f) => f.source))
  if (misplaced) {
    console.error(`${misplaced}\n\n${USAGE}`)
    return 2
  }

  const bytesFor = (f: LoadedInputFile): Promise<Buffer> => (f.bytes ? Promise.resolve(f.bytes) : readFile(f.path))
  // Where a document's pictures by path are read from; an archive entry has no folder of its own.
  const folderFor = (f: LoadedInputFile): string | undefined => (f.bytes ? undefined : dirname(resolve(f.path)))

  // Two inputs from different folders can share a basename; overwriting by
  // default then destroyed one of them at exit 0. Disambiguate instead.
  const claimed = new Set<string>()
  function claim(outPath: string): string {
    if (!claimed.has(outPath)) {
      claimed.add(outPath)
      return outPath
    }
    const ext = /\.[^.\\/]+$/.exec(outPath)?.[0] ?? ''
    const stem = ext ? outPath.slice(0, -ext.length) : outPath
    for (let i = 2; ; i++) {
      const candidate = `${stem}-${i}${ext}`
      if (!claimed.has(candidate)) {
        claimed.add(candidate)
        return candidate
      }
    }
  }

  async function writeOut(outPath: string, bytes: Buffer): Promise<void> {
    // A conversion keeps only what the reader understood: written over its own
    // input (notes.md --to md, beside itself), the rest of the file was lost.
    if (await isProtected(outPath)) {
      throw new Error(`refusing to overwrite an input file: ${outPath} (name another with --out)`)
    }
    if (req.noClobber && existsSync(outPath)) {
      throw new Error(`refusing to overwrite (--no-clobber): ${outPath}`)
    }
    await mkdir(dirname(resolve(outPath)), { recursive: true })
    await writeFile(outPath, bytes)
    writtenFiles++
    writtenBytes += bytes.length
    console.log(outPath)
  }

  function selectTable(parts: WritePart[]): WritePart[] {
    // csv and json both write one file per table; --table selects one of them.
    if (!req.table || (req.to !== 'csv' && req.to !== 'json')) return parts
    const part = parts[req.table - 1]
    if (!part) throw new Error(`table ${req.table} not found (document has ${parts.length})`)
    return [{ suffix: '', bytes: part.bytes }]
  }

  if (req.merge) {
    try {
      const items = await Promise.all(
        loaded.map(async (f) => ({
          bytes: await bytesFor(f),
          filename: basename(f.path),
          source: f.source,
          read: opts.read,
          sourceDir: folderFor(f),
          ocr: req.ocr,
          ocrLanguage: opts.ocrLanguage,
        })),
      )
      const out = await mergeToTarget(
        items,
        req.to,
        opts,
        req.headings,
        { onAdvice: noteFor(basename(req.out!)) },
      )
      await writeOut(req.out!, out.parts[0].bytes)
    } catch (err) {
      console.error(formatCliError(`merge: ${(err as Error).message}`, color))
      return 1
    }
    if (process.stderr.isTTY) {
      console.error(formatCliSummary({ written: writtenFiles, failed, bytes: writtenBytes, elapsedMs: Date.now() - startedAt }, color))
    }
    return failed ? 1 : 0
  }

  const outIsDir =
    req.out !== undefined && (loaded.length > 1 || (existsSync(req.out) && statSync(req.out).isDirectory()))
  if (outIsDir) await mkdir(req.out!, { recursive: true })

  for (const f of loaded) {
    try {
      // The GUI disables invalid targets; the CLI must refuse them rather than
      // writing, say, a base64 data URI into a .txt file.
      const valid = allowedTargets([{ format: f.source, imageMode: req.ocr ? 'ocr' : 'embed' }])
      if (!valid.includes(req.to)) {
        throw new Error(
          `cannot convert ${f.source} to ${req.to}` +
            (f.source === 'image' && !req.ocr ? ' — add --ocr to read the text in an image' : ''),
        )
      }
      const out = await runConversion(await bytesFor(f), basename(f.path), f.source, req.to, opts, {
        onAdvice: noteFor(basename(f.path)),
        sourceDir: folderFor(f),
      })
      const parts = selectTable(out.parts)
      for (const part of parts) {
        await writeOut(
          claim(
            resolveOutPath({
              out: req.out,
              outIsDir,
              inputPath: f.path,
              suffix: part.suffix,
              ext: EXTENSIONS[req.to],
            }),
          ),
          part.bytes,
        )
      }
    } catch (err) {
      console.error(formatCliError(`${f.path}: ${(err as Error).message}`, color))
      failed++
    }
  }
  if (process.stderr.isTTY) {
    console.error(formatCliSummary({ written: writtenFiles, failed, bytes: writtenBytes, elapsedMs: Date.now() - startedAt }, color))
  }
  return failed ? 1 : 0
}
