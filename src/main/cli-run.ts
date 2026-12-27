import { existsSync, statSync, watch as fsWatch } from 'fs'
import { readFile, writeFile, mkdir, readdir } from 'fs/promises'
import { basename, dirname, join, relative, resolve } from 'path'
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
import { formatOutputName } from '../core/naming'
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
  /** Relative subfolder when expanded from a directory input. */
  relDir?: string
  /** Only archive entries and stdin carry bytes; real files are re-read when converted. */
  bytes?: Buffer
  source: SourceFormat
}

async function readStdin(): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

async function walkDir(dir: string, root = dir): Promise<Array<{ full: string; relDir: string }>> {
  const out: Array<{ full: string; relDir: string }> = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'Thumbs.db' || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await walkDir(full, root)))
    } else if (entry.isFile()) {
      const rel = relative(root, dir)
      out.push({ full, relDir: rel === '.' ? '' : rel })
    }
  }
  return out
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
  const jsonResults: Array<{ input: string; output?: string; bytes?: number; error?: string }> = []
  const quiet = req.quiet === true
  const toStdout = req.out === '-'
  if (!quiet && !req.json) {
    for (const note of built.notes) console.error(formatCliNote('settings', note, color))
  }
  const opts = built.options
  if (req.css) {
    try {
      opts.customCss = await readFile(req.css, 'utf8')
    } catch (err) {
      console.error(formatCliError(`--css: ${(err as Error).message}`, color))
      return 2
    }
  }

  let failed = 0

  /** Advice on stderr as `NOTE <name>: …`, with the flags to try when there are some. */
  const noteFor =
    (name: string) =>
    (_kind: string, message: string, suggestion?: { pageSize: string; landscape: boolean }): void => {
      if (quiet || req.json) return
      const flags = suggestion
        ? ` Try: --page ${suggestion.pageSize} --orientation ${suggestion.landscape ? 'landscape' : 'portrait'}`
        : ''
      // Some advice already ends its sentence; don't print "..".
      console.error(formatCliNote(name, `${message}${/[.!?]$/.test(message) ? '' : '.'}${flags}`, color))
    }

  /**
   * Resolve inputs to a work list WITHOUT holding their bytes: reading all of
   * them up front meant a 94 MB corpus peaked at 2 GB (4 GB to docx). Only
   * archive entries and stdin keep their buffer.
   */
  const loaded: LoadedInputFile[] = []
  const addFile = async (input: string, relDir?: string): Promise<void> => {
    const bytes = input === '-' ? await readStdin() : await readFile(input)
    if (input !== '-') protectFile(input)
    const displayName = input === '-' ? 'stdin' : basename(input)
    if (req.from) {
      loaded.push({ path: displayName === 'stdin' ? 'stdin' : input, relDir, ...(input === '-' ? { bytes } : {}), source: req.from })
      return
    }
    const det = detect(bytes, input === '-' ? undefined : displayName)
    if (det.kind === 'unsupported') throw new Error(det.reason)
    if (det.kind === 'archive') {
      for (const entry of await expandZipArchive(bytes)) {
        const entryDet = detect(entry.bytes, entry.filename)
        if (entryDet.kind !== 'ok') continue
        loaded.push({ path: entry.filename, relDir, bytes: entry.bytes, source: entryDet.format })
      }
      return
    }
    loaded.push({ path: input === '-' ? 'stdin' : input, relDir, ...(input === '-' ? { bytes } : {}), source: det.format })
  }
  for (const input of req.inputs) {
    try {
      if (input !== '-' && existsSync(input) && statSync(input).isDirectory()) {
        for (const f of await walkDir(input)) {
          await addFile(f.full, f.relDir || undefined)
        }
        continue
      }
      await addFile(input)
    } catch (err) {
      console.error(formatCliError(`${input}: ${(err as Error).message}`, color))
      jsonResults.push({ input, error: (err as Error).message })
      failed++
    }
  }
  if (loaded.length === 0) {
    if (req.json) console.log(JSON.stringify({ written: 0, failed, bytes: 0, results: jsonResults }))
    return 1
  }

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

  async function writeOut(outPath: string, bytes: Buffer, inputName: string): Promise<void> {
    if (toStdout) {
      process.stdout.write(bytes)
      writtenFiles++
      writtenBytes += bytes.length
      jsonResults.push({ input: inputName, output: '-', bytes: bytes.length })
      return
    }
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
    jsonResults.push({ input: inputName, output: outPath, bytes: bytes.length })
    if (!req.json) console.log(outPath)
  }

  function finish(): number {
    if (req.json) {
      const payload = JSON.stringify({ written: writtenFiles, failed, bytes: writtenBytes, elapsedMs: Date.now() - startedAt, results: jsonResults })
      if (toStdout) console.error(payload)
      else console.log(payload)
    } else if (!quiet && process.stderr.isTTY) {
      console.error(formatCliSummary({ written: writtenFiles, failed, bytes: writtenBytes, elapsedMs: Date.now() - startedAt }, color))
    }
    return failed ? 1 : 0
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
      await writeOut(req.out!, out.parts[0].bytes, 'merge')
    } catch (err) {
      console.error(formatCliError(`merge: ${(err as Error).message}`, color))
      jsonResults.push({ input: 'merge', error: (err as Error).message })
      failed++
      return finish()
    }
    return finish()
  }

  const outIsDir =
    !toStdout &&
    req.out !== undefined &&
    (loaded.length > 1 || (existsSync(req.out) && statSync(req.out).isDirectory()))
  if (outIsDir) await mkdir(req.out!, { recursive: true })

  let idx = 0
  for (const f of loaded) {
    idx++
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
        password: opts.password,
        pages: opts.pdf?.pages,
      })
      const parts = selectTable(out.parts)
      for (const part of parts) {
        let outPath: string
        if (toStdout) {
          outPath = '-'
        } else if (req.outPattern && outIsDir) {
          const stem = basename(f.path).replace(/\.[^.]+$/, '')
          const name = formatOutputName(req.outPattern, {
            name: stem,
            ext: `${part.suffix}${EXTENSIONS[req.to]}`,
            target: req.to,
            index: idx,
          })
          outPath = claim(join(req.out!, f.relDir ?? '', name))
        } else {
          const baseDir = outIsDir && f.relDir ? join(req.out!, f.relDir) : req.out
          outPath = claim(
            resolveOutPath({
              out: baseDir,
              outIsDir,
              inputPath: f.path,
              suffix: part.suffix,
              ext: EXTENSIONS[req.to],
            }),
          )
        }
        await writeOut(outPath, part.bytes, f.path)
      }
    } catch (err) {
      console.error(formatCliError(`${f.path}: ${(err as Error).message}`, color))
      jsonResults.push({ input: f.path, error: (err as Error).message })
      failed++
    }
  }
  const code = finish()
  if (req.watch && !toStdout) {
    const watchTargets = req.inputs.filter((p) => p !== '-' && existsSync(p))
    if (watchTargets.length > 0) {
      if (!quiet && !req.json) console.error(`Watching ${watchTargets.join(', ')} (Ctrl+C to stop)...`)
      await new Promise<void>((resolveWatch) => {
        const timers = new Map<string, NodeJS.Timeout>()
        const watchers = watchTargets.map((targetPath) =>
          fsWatch(targetPath, { recursive: statSync(targetPath).isDirectory() }, () => {
            const prev = timers.get(targetPath)
            if (prev) clearTimeout(prev)
            timers.set(
              targetPath,
              setTimeout(() => {
                void runCli(argv.filter((a) => a !== '--watch'))
              }, 200),
            )
          }),
        )
        process.once('SIGINT', () => {
          for (const w of watchers) w.close()
          for (const t of timers.values()) clearTimeout(t)
          resolveWatch()
        })
      })
    }
  }
  return code
}
