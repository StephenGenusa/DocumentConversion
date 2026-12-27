import { app, shell, BrowserWindow, ipcMain, dialog, clipboard, session } from 'electron'
import type { OpenDialogOptions, OpenDialogReturnValue, SaveDialogOptions, SaveDialogReturnValue, WebContents } from 'electron'
import { createDialogGate } from './dialogs'
import { join, dirname, isAbsolute, basename } from 'path'
import { writeFile, readFile, stat, readdir } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { detect } from '../core/detect'
import { allFileUrisToPaths } from '../core/uri'
import { EXTENSIONS, TABLE_TARGETS, type SourceFormat, type TargetFormat } from '../core/types'
import type { DetectResult } from '../core/detect'
import { featuresHint } from '../core/features-hint'
import { jsonIsTable } from '../core/readers/json'
import { ConversionError } from '../core/errors'
import { createJob, cancelJob, finishJob, runBatch, throwIfCanceled, type BatchRow } from './jobs'
import {
  blockHostedFileUrls,
  clipboardFlavors,
  converter,
  mergeToTarget,
  printHtml,
  readForConversion,
  pictureContext,
  renderHost,
  runConversion,
  sqliteHost,
} from './conversion'
import { createRecentStore, type RecentStore } from './recent-files'
import { pictureType } from '../core/pictures'
import { renderDocumentShell } from '../core/shell'
import { tableGrid } from '../core/table-grid'
import { insertToc } from '../core/toc'
import { applyMetadata } from '../core/metadata'
import { rasterizePdfPreview } from '../core/writers/raster'
import { buildStaticSlidesPreview } from '../core/writers/revealjs'
import { runCli } from './cli-run'
import { folderOf, inputBytes, readHandle, registerPath, stampOf } from './file-handles'
import { createOpenQueue, pathsFromArgs } from './launch-files'
import { isBinaryTarget } from '../core/target-validity'
import { outputMeta } from '../core/output-meta'
import { expandZipArchive } from '../core/zip-expand'

interface BatchItemPayload {
  base64: string
  /** Token for the file on disk; when set, the file is read instead of `base64`. */
  handle?: string
  filename?: string
  source: SourceFormat
  ocrLanguage?: string
  ocr?: unknown
  sourceDir?: string
  read?: unknown
}
import { downloadPack, installedCodes, listPacks, removePack } from './ocr-packs'
import { openSettings, regionOf, settingsIpcHandlers, SETTINGS_IPC_CHANNELS, type SettingsStore } from './settings'
import { conversionOptions, webPolicy } from './conversion-options'
import { renderEditableText } from '../core/text-intake'
import { defaultSavePath, defaultSaveDir, rememberDir, rememberSaveDir } from './save-location'
import { protectFile, isProtected, chooseSavePath } from './protected-files'
import { shouldUseHtmlFlavor } from '../core/paste-flavors'
import { pastedHtmlToHub } from '../core/remote-images'
import { loadUrl } from '../core/readers/url'
import type { ReadContext } from '../core/types'
import { urlFetchDeps } from './net'
import { appTitle, PACKAGE_NAME, PRODUCT_NAME } from './app-identity'
import { integrateAppImage } from './desktop-entry'
import { installAppMenu } from './menu'
import { readSample, type SampleId } from './samples'
import { isSampleId } from '../core/samples'
import { openAboutWindow } from './about-window'
import { previewForEditor, renderForEditor } from './render-ipc'

// CLI mode: `DocumentConverter convert ...` (packaged, argv[1]) or
// `electron <app-path> convert ...` (dev, argv[2]).
const CLI_WORDS = ['convert', '--help', '-h', 'help', '--version', '-v']
const cliArgIndex = CLI_WORDS.includes(process.argv[1])
  ? 1
  : CLI_WORDS.includes(process.argv[2])
    ? 2
    : -1
const isCli = cliArgIndex >= 0

if (isCli) {
  // A dependency still uses node's deprecated punycode, and pdfjs narrates
  // font quirks. Both went to stderr on every run, so any script treating
  // stderr as failure misfired on a successful conversion.
  process.noDeprecation = true
  // userData is where the window saves its settings, which `--settings app`
  // reads, and its downloaded OCR packs, which `--ocr-lang` needs. Electron
  // names it after package.json, so a packaged build and `electron .` already
  // agree with the window; `electron out/main/index.js` has no package.json
  // beside it and would look in ~/.config/Electron. Chromium's
  // --user-data-dir (a run with its own profile) still wins.
  if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), PACKAGE_NAME))
}

// Files the OS hands the app: dropped on its Dock or dock icon or shortcut, or
// opened with it (launch-files.ts). The window is one instance: a second
// launch passes its files to this one and exits. The CLI takes no lock, so a
// conversion still runs while the window is open.
const openQueue = createOpenQueue((paths) => void sendOpened(paths))
/** The arguments after the program, and after the app path under `electron <path>`. */
const launchArgs = (argv: string[]): string[] => argv.slice(process.defaultApp ? 2 : 1)

if (!isCli) {
  if (!app.requestSingleInstanceLock()) app.exit(0)
  openQueue.add(pathsFromArgs(launchArgs(process.argv), process.cwd()))
  app.on('second-instance', (_e, argv, cwd) => {
    openQueue.add(pathsFromArgs(launchArgs(argv), cwd))
    if (app.isReady()) bringForward()
  })
  // macOS sends these instead of arguments, from before the app is ready on.
  app.on('open-file', (e, path) => {
    e.preventDefault()
    openQueue.add([path])
    if (app.isReady()) bringForward()
  })
}

// Grow-to-fit is suppressed once the user resizes manually (spec §F0: no snap-back).
const resizeState = new WeakMap<BrowserWindow, { lastSet: [number, number]; userResized: boolean; base: number }>()

const FILTERS: Record<TargetFormat, { name: string; extensions: string[] }> = {
  txt: { name: 'Plain text', extensions: ['txt'] },
  md: { name: 'Markdown', extensions: ['md', 'markdown'] },
  docx: { name: 'Word document', extensions: ['docx'] },
  pdf: { name: 'PDF', extensions: ['pdf'] },
  html: { name: 'HTML', extensions: ['html', 'htm'] },
  epub: { name: 'EPUB e-book', extensions: ['epub'] },
  revealjs: { name: 'Slides (HTML)', extensions: ['html'] },
  azw3: { name: 'Kindle e-book (AZW3)', extensions: ['azw3'] },
  azw4: { name: 'Kindle print replica (AZW4)', extensions: ['azw4'] },
  odt: { name: 'OpenDocument text', extensions: ['odt'] },
  png: { name: 'PNG image', extensions: ['png'] },
  jpg: { name: 'JPEG image', extensions: ['jpg', 'jpeg'] },
  csv: { name: 'CSV', extensions: ['csv'] },
  json: { name: 'JSON', extensions: ['json'] },
  xlsx: { name: 'Excel workbook', extensions: ['xlsx'] },
}

/**
 * Detection, plus what the input card needs to know before anything is
 * converted (spec 2a, V2): whether a JSON file reads as a table, which decides
 * whether the Table / Formatted JSON choice is shown, how many views a
 * database has, which decides whether Include view results is, and whether a
 * text document holds diagrams, which decides whether the Diagrams choice is
 * (spec V1; a file never opened in the pane has no other way to say).
 */
async function detectWithHints(bytes: Buffer, filename?: string): Promise<DetectResult> {
  const d = detect(bytes, filename)
  if (d.kind === 'ok' && d.format === 'json') return { ...d, jsonTable: jsonIsTable(bytes, filename) }
  if (d.kind === 'ok' && d.format === 'sqlite') return { ...d, viewCount: await sqliteHost.viewCount(bytes) }
  if (d.kind === 'ok') {
    const features = await featuresHint(bytes, d.format, filename)
    if (features) return { ...d, features }
  }
  return d
}

function baseName(filename?: string): string {
  if (!filename) return 'document'
  const noPath = filename.split(/[\\/]/).pop() ?? filename
  return noPath.replace(/\.[^.]+$/, '') || 'document'
}

/** The converter's window: About and the hidden render window are windows too. */
let mainWindow: BrowserWindow | null = null

/** Every native dialog: modal on the window that asked, one at a time (dialogs.ts). */
const dialogs = createDialogGate()
const CANCELED_OPEN: OpenDialogReturnValue = { canceled: true, filePaths: [] }
const CANCELED_SAVE: SaveDialogReturnValue = { canceled: true, filePath: '' }

/** The window a request came from, which owns its dialog; the converter's window if that has none. */
function dialogOwner(sender: WebContents): BrowserWindow | null {
  return BrowserWindow.fromWebContents(sender) ?? mainWindow
}

/** An open dialog (files or a folder) on the asking window, through the gate. */
function openDialog(sender: WebContents, options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  return dialogs.show(dialogOwner(sender), (win) => (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)), CANCELED_OPEN)
}

/** A save dialog on the asking window, through the gate. */
function saveDialog(sender: WebContents, options: SaveDialogOptions): Promise<SaveDialogReturnValue> {
  return dialogs.show(dialogOwner(sender), (win) => (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options)), CANCELED_SAVE)
}

/**
 * A save dialog that will not take a file the user added (protected-files.ts):
 * picking one says why and opens the dialog again, on a free name. Null when
 * the user cancels.
 */
function pickSavePath(sender: WebContents, defaultPath: string, filters: SaveDialogOptions['filters']): Promise<string | null> {
  return chooseSavePath(
    defaultPath,
    async (offer) => {
      const save = await saveDialog(sender, { defaultPath: offer, filters })
      return save.canceled || !save.filePath ? null : save.filePath
    },
    async (picked) => {
      const options = {
        type: 'warning' as const,
        title: 'Choose another name',
        message: `${basename(picked)} is a file you added, so it can't be saved over.`,
        detail: 'A conversion keeps only what the converter understood. Saving over the original would lose the rest of it, so choose another name.',
        buttons: ['Choose another name'],
      }
      await dialogs.show(dialogOwner(sender), (win) => (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)), {
        response: 0,
        checkboxChecked: false,
      })
    },
  )
}

/** The last word before a write: a file the user added is never replaced, whatever route led here. */
async function refuseOriginal(path: string): Promise<void> {
  if (await isProtected(path)) {
    throw new ConversionError('write-failed', `${basename(path)} is a file you added, so it was not saved over. Nothing was written.`)
  }
}

/**
 * Settings… from the menu or its accelerator (settings spec 7.1). The dialog
 * is the page's own, so the window is brought forward and asked to open it.
 * With no window (macOS keeps running after the last one closes) one is
 * opened first and asked once it has loaded.
 */
function openSettingsDialog(): void {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => win.webContents.send('app:open-settings'))
  else win.webContents.send('app:open-settings')
}

/** The window, restored and in front; one is opened if there is none. */
function bringForward(): BrowserWindow {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
  return win
}

/**
 * Files the OS handed the app, read as the Open dialog reads them. One that
 * cannot be read is named in `error`; the rest still open.
 */
async function loadOpened(paths: string[]): Promise<{ loaded: LoadedFile[]; error?: string }> {
  const loaded: LoadedFile[] = []
  const failed: string[] = []
  for (const path of paths) {
    try {
      loaded.push(...(await loadPath(path)))
    } catch {
      failed.push(path.split(/[\\/]/).pop() ?? path)
    }
  }
  return failed.length ? { loaded, error: `Could not open ${failed.join(', ')}` } : { loaded }
}

async function sendOpened(paths: string[]): Promise<void> {
  const payload = await loadOpened(paths)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:files-opened', payload)
}

/**
 * Help → Sample Documents → one of them: read here and sent to the window as
 * an untitled copy (no file handle, no folder), detected as a dropped file
 * is, so it opens the way that file would.
 */
async function openSample(id: SampleId): Promise<void> {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
  let payload
  try {
    const sample = await readSample(id)
    payload = { ...sample, detected: await detectWithHints(Buffer.from(sample.base64, 'base64'), sample.filename) }
  } catch (err) {
    payload = { error: `The sample could not be opened: ${(err as Error).message}` }
  }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => win.webContents.send('app:open-sample', payload))
  else win.webContents.send('app:open-sample', payload)
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 560,
    minHeight: 480,
    title: appTitle(),
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    openQueue.detach()
  })

  // The page's own <title> would replace the version-bearing one on load.
  win.on('page-title-updated', (e) => e.preventDefault())
  // The hidden render window is a window too: left open, it would keep the
  // app running (window-all-closed never fires) until its idle close.
  win.on('closed', () => renderHost.close())

  win.on('ready-to-show', () => {
    win.show()
    const [w, h] = win.getContentSize()
    resizeState.set(win, { lastSet: [w, h], userResized: false, base: h })
    win.on('resize', () => {
      const st = resizeState.get(win)
      if (!st) return
      const [cw, ch] = win.getContentSize()
      if (Math.abs(cw - st.lastSet[0]) > 2 || Math.abs(ch - st.lastSet[1]) > 2) st.userResized = true
    })
  })
  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

interface LoadedFile {
  filename: string
  base64: string
  detected: DetectResult
  sourceDir?: string
  /** Token for re-reading this file at convert time; see file-handles.ts. */
  handle?: string
}

/**
 * A ZIP expands into its entries; everything else is a single input.
 *
 * `path` is given when the bytes came from a file on disk. A single input then
 * gets a handle, so a later conversion reads the file again instead of reusing
 * these bytes. Zip entries get none: an entry has no file of its own to go
 * back to, so it stays the snapshot it was expanded as.
 */
async function loadBytes(bytes: Buffer, filename: string, sourceDir?: string, path?: string): Promise<LoadedFile[]> {
  // Whatever it turns out to be, a file read from disk is never written over.
  if (path) protectFile(path)
  const detected = await detectWithHints(bytes, filename)
  if (detected.kind !== 'archive') {
    const handle = path ? registerPath(path) : undefined
    return [{ filename, base64: bytes.toString('base64'), detected, sourceDir, handle }]
  }
  const entries = await expandZipArchive(bytes)
  // An entry has no folder of its own, so it inherits the archive's.
  // One at a time: a database entry's hint starts an engine worker.
  const loaded: LoadedFile[] = []
  for (const entry of entries) {
    loaded.push({
      filename: entry.filename,
      base64: entry.bytes.toString('base64'),
      detected: await detectWithHints(entry.bytes, entry.filename),
      sourceDir,
    })
  }
  return loaded
}

let recentStore: RecentStore | null = null

async function walkFolder(dir: string, cap = 100): Promise<string[]> {
  const out: string[] = []
  const visit = async (current: string): Promise<void> => {
    if (out.length >= cap) return
    const entries = await readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      if (out.length >= cap) break
      if (entry.name.startsWith('.') || entry.name === 'Thumbs.db' || entry.name === 'node_modules') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) await visit(full)
      else if (entry.isFile()) out.push(full)
    }
  }
  await visit(dir)
  return out
}

async function loadPath(path: string): Promise<LoadedFile[]> {
  const info = await stat(path)
  if (info.isDirectory()) {
    const files = await walkFolder(path)
    const out: LoadedFile[] = []
    for (const f of files) {
      const bytes = await readFile(f)
      out.push(...(await loadBytes(bytes, basename(f), dirname(f), f)))
    }
    return out
  }
  recentStore?.add(path)
  const bytes = await readFile(path)
  return loadBytes(bytes, path.split(/[\\/]/).pop() ?? path, dirname(path), path)
}

function registerIpc(settings: SettingsStore): void {
  // The page asks once it can show them; files the OS handed the app after
  // that are sent to it (`app:files-opened`).
  ipcMain.handle('app:take-opened-files', () => loadOpened(openQueue.take()))

  ipcMain.handle('app:open-file', async (e) => {
    const res = await openDialog(e.sender, { properties: ['openFile', 'multiSelections'] })
    if (res.canceled || res.filePaths.length === 0) return null
    return (await Promise.all(res.filePaths.map(loadPath))).flat()
  })

  // Renderer-side drops arrive as bytes; archives still expand here.
  ipcMain.handle(
    'app:expand-archive',
    async (_e, { base64, filename, sourceDir }: { base64: string; filename: string; sourceDir?: string }) =>
      loadBytes(Buffer.from(base64, 'base64'), filename, sourceDir),
  )

  ipcMain.handle('app:detect', async (_e, { base64, filename }: { base64: string; filename?: string }) => {
    return detectWithHints(Buffer.from(base64, 'base64'), filename)
  })

  // Some Linux file managers drop `text/uri-list` instead of File objects.
  ipcMain.handle('app:load-uri-list', async (_e, { uriList }: { uriList: string }) => {
    const paths = allFileUrisToPaths(uriList)
    if (paths.length === 0) return null
    return (await Promise.all(paths.map(loadPath))).flat()
  })

  // A dropped File reaches the renderer as bytes with no path. The preload
  // resolves the path and registers it here, and gets back the token the
  // renderer keeps. Only a real file is registered.
  ipcMain.handle('app:register-file', async (_e, { path }: { path: unknown }) => {
    try {
      if (typeof path !== 'string' || !isAbsolute(path) || !(await stat(path)).isFile()) return null
      protectFile(path)
      return registerPath(path)
    } catch {
      return null
    }
  })

  // Lets the renderer notice that a file open in the edit pane was written
  // since the pane was loaded from it.
  ipcMain.handle('app:file-stamp', (_e, { handle }: { handle: unknown }) =>
    typeof handle === 'string' ? stampOf(handle) : null,
  )

  // Pasted text: the Diagrams hint too, for pasted AsciiDoc or reStructuredText
  // that stays an input card (Markdown opens in the pane and is read there).
  ipcMain.handle('app:detect-text', async (_e, { text }: { text: string }) => {
    const bytes = Buffer.from(text, 'utf8')
    const d = detect(bytes)
    const features = d.kind === 'ok' ? await featuresHint(bytes, d.format) : undefined
    return features && d.kind === 'ok' ? { ...d, features } : d
  })

  ipcMain.handle('app:cancel', (_e, { jobId }: { jobId: string }) => cancelJob(jobId))

  // Clipboard intake: HTML is sanitized HERE, before the renderer ever parses it.
  /**
   * Progress and Skip for a paste or a web page whose images are being
   * fetched, Settings → Web as they are now, and the notice when fetching is
   * off (read with `notice()` once the read is done).
   */
  const fetchContext = (e: Electron.IpcMainInvokeEvent, jobId?: string): { ctx: ReadContext; notice: () => string | undefined } => {
    let notice: string | undefined
    const ctx: ReadContext = {
      web: webPolicy(settings.get()),
      onAdvice: (_kind, message) => {
        notice = message
      },
      ...(jobId
        ? {
            signal: createJob(jobId),
            onProgress: (stage: string, percent?: number) => {
              if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
            },
          }
        : {}),
    }
    return { ctx, notice: () => notice }
  }

  ipcMain.handle('app:read-clipboard', async (e, { jobId }: { jobId?: string } = {}) => {
    const html = clipboard.readHTML()
    const text = clipboard.readText()
    // Same rule as a Ctrl+V paste, so the button and the keystroke agree.
    if (shouldUseHtmlFlavor(html ?? '', text ?? '')) {
      try {
        const { ctx, notice } = fetchContext(e, jobId)
        const hub = await pastedHtmlToHub(html, urlFetchDeps, ctx)
        return { kind: 'html' as const, html: hub, ...(notice() ? { notice: notice() } : {}) }
      } finally {
        if (jobId) finishJob(jobId)
      }
    }
    const image = clipboard.readImage()
    if (!image.isEmpty()) return { kind: 'image' as const }
    if (text && text.trim()) return { kind: 'text' as const, text }
    return { kind: 'empty' as const }
  })

  // Pasted images arrive as remote URLs the edit pane's CSP will not load, so
  // they are fetched and embedded here; see pastedHtmlToHub.
  ipcMain.handle('app:sanitize-html', async (e, { html, jobId }: { html: string; jobId?: string }) => {
    try {
      const { ctx, notice } = fetchContext(e, jobId)
      const hub = await pastedHtmlToHub(html, urlFetchDeps, ctx)
      return { html: hub, ...(notice() ? { notice: notice() } : {}) }
    } finally {
      if (jobId) finishJob(jobId)
    }
  })

  // Pasted text that opens in the edit pane is rendered HERE, by the same
  // reader the conversion would use, and sanitized before the renderer parses
  // it — the same contract as `app:sanitize-html` above.
  ipcMain.handle('app:text-to-html', (_e, { text, format }: { text: string; format: string }) =>
    renderEditableText(text, format),
  )

  /**
   * Read an input into hub HTML so it can be opened in the edit pane.
   *
   * The conversion path already understands an item that carries `html` - it
   * sends it as an html source - so this is the only piece that was missing
   * between "a file was dropped" and "you can edit it before converting".
   *
   * It is the same read the conversion performs, run early. Nothing is
   * converted twice: once the pane holds the document, the edited HTML is what
   * gets written, not the original file.
   */
  ipcMain.handle(
    'app:file-to-html',
    async (
      e,
      {
        base64,
        handle,
        filename,
        source,
        ocr,
        ocrLanguage,
        read,
        jobId,
      }: {
        base64: string
        handle?: string
        filename?: string
        source: SourceFormat
        ocr?: unknown
        ocrLanguage?: unknown
        read?: unknown
        jobId?: string
      },
    ) => {
      const ctx: ReadContext = jobId
        ? {
            signal: createJob(jobId),
            onProgress: (stage, percent) => {
              if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
            },
          }
        : {}
      // The same read the conversion would do, so the same settings: the
      // card's choices where it shows them, the saved defaults otherwise.
      const opts = conversionOptions(settings.get(), { read, ocrLanguage })
      let notice: string | undefined
      Object.assign(ctx, opts.read, {
        web: opts.web,
        sourceDir: folderOf(handle),
        onAdvice: (_kind: string, message: string) => {
          notice ??= message
        },
      })
      try {
        // The stamp goes back with the html: it is what the pane was loaded
        // from, and what a later change on disk is measured against.
        const input = handle ? await readHandle(handle) : { bytes: Buffer.from(base64, 'base64'), stamp: undefined }
        const hub = await readForConversion(
          input.bytes,
          filename,
          source,
          ocr === true,
          ctx,
          opts.ocrLanguage,
        )
        // `limited`: a record source cut to the print limit, so an edited copy
        // holds only those records; the card says so.
        return {
          kind: 'ok' as const,
          html: hub.html,
          title: hub.title,
          stamp: input.stamp,
          limited: hub.limited === true,
          features: hub.features,
          // Web pictures left unfetched (Settings → Web), said when the pane opens.
          ...(notice ? { notice } : {}),
        }
      } catch (err) {
        const code = err instanceof ConversionError ? err.code : 'read-failed'
        return { kind: 'error' as const, code, message: (err as Error).message }
      } finally {
        if (jobId) finishJob(jobId)
      }
    },
  )

  ipcMain.handle('app:load-url', async (e, { url, jobId }: { url: string; jobId?: string }) => {
    // The local-network setting applies to the page too; fetching off, only to its pictures.
    const { ctx, notice } = fetchContext(e, jobId)
    try {
      const res = await loadUrl(url, urlFetchDeps, ctx)
      if (res.kind === 'html') {
        const said = notice()
        return { kind: 'html' as const, html: res.html, title: res.title, sourceName: res.sourceName, ...(said ? { notice: said } : {}) }
      }
      // Non-HTML URL: hand back as a normal file load (a URL to a PDF/CSV/image just works).
      return {
        kind: 'file' as const,
        base64: res.bytes.toString('base64'),
        filename: res.filename,
        detected: detect(res.bytes, res.filename),
      }
    } catch (err) {
      const code = err instanceof ConversionError ? err.code : 'unexpected'
      return { kind: 'error' as const, code, message: (err as Error).message }
    } finally {
      if (jobId) finishJob(jobId)
    }
  })

  ipcMain.handle('ocr:list-languages', () => listPacks())

  // A pack coming or going can change the OCR language in force (a saved
  // language whose pack is gone reads as English), and the windows follow it.
  ipcMain.handle('ocr:download-language', async (_e, { code, set, sha256 }: { code: string; set?: unknown; sha256?: unknown }) => {
    const result = await downloadPack(
      String(code),
      set === 'best' ? 'best' : 'fast',
      typeof sha256 === 'string' ? sha256 : undefined,
    )
    settings.packsChanged()
    return result
  })

  ipcMain.handle('ocr:remove-language', async (_e, { code, set }: { code: string; set?: unknown }) => {
    // No model named: the whole language goes, whichever models it has.
    const result = await removePack(String(code), set === 'best' || set === 'fast' ? set : undefined)
    settings.packsChanged()
    return result
  })

  ipcMain.handle('app:resize-content', (e, { height, reset }: { height?: number; reset?: boolean }) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed() || win.isMaximized()) return
    const st = resizeState.get(win)
    if (!st || st.userResized) return
    const [w] = win.getContentSize()
    const target = reset ? st.base : Math.min(Math.max(height ?? st.base, st.base), 1000)
    st.lastSet = [w, target]
    win.setContentSize(w, target, false)
  })

  ipcMain.handle(
    'app:convert-copy',
    async (
      e,
      {
        base64,
        handle,
        filename,
        source,
        target,
        pdf,
        slides,
        epub,
        metadata,
        toc,
        tocDepth,
        customCss,
        password,
        table,
        documentTheme,
        renderedFormat,
        ocr,
        ocrLanguage,
        read,
        jobId,
      }: {
        base64: string
        handle?: string
        filename?: string
        source: SourceFormat
        target: TargetFormat
        pdf?: unknown
        slides?: unknown
        epub?: unknown
        metadata?: unknown
        toc?: unknown
        tocDepth?: unknown
        customCss?: unknown
        password?: unknown
        table?: unknown
        documentTheme?: unknown
        renderedFormat?: unknown
        ocr?: unknown
        ocrLanguage?: unknown
        read?: unknown
        jobId?: string
      },
    ) => {
      // One list in target-validity.ts, not a hand-written pair here: epub
      // and xlsx were both missing from this guard, so a zip was copied to
      // the clipboard as utf8 mojibake and reported as copied.
      if (isBinaryTarget(target)) {
        return {
          status: 'error' as const,
          code: 'clipboard-unsupported',
          message: 'Binary formats cannot be copied to the clipboard',
        }
      }
      // Notices (a diagram kept as source, web pictures not fetched…) go with
      // the result, as a save's do; page-fit advice is for a PDF, never copied.
      const notes: string[] = []
      const ctx: ReadContext = {
        onAdvice: (kind, message) => {
          if (kind !== 'landscape' && !notes.includes(message)) notes.push(message)
        },
        ...(jobId
          ? {
              signal: createJob(jobId),
              onProgress: (stage: string, percent?: number) => {
                if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
              },
            }
          : {}),
      }
      try {
        // The settings as they are now; a change during the job is for the next one.
        const opts = conversionOptions(settings.get(), {
          pdf,
          slides,
          epub,
          metadata,
          toc,
          tocDepth,
          customCss,
          password,
          table,
          documentTheme,
          renderedFormat,
          ocr,
          ocrLanguage,
          read,
        })
        const bytes = await inputBytes({ base64, handle })
        ctx.sourceDir = folderOf(handle)
        if (target === 'html') {
          // Rich flavor for Word/Teams/Outlook paste targets + plain-text flavor for editors.
          // Diagrams and SVG images go as PNG whatever is chosen (clipboardFlavors).
          const flavors = await clipboardFlavors(bytes, filename, source, opts, ctx)
          clipboard.write(flavors)
          return { status: 'copied' as const, ...(notes.length ? { notes } : {}) }
        }
        // csv with multiple tables: the clipboard carries table N (default 1 of N).
        const out = await runConversion(bytes, filename, source, target, opts, ctx)
        // The write above resolved, but the user may have canceled during it;
        // the clipboard is the side effect they were canceling.
        throwIfCanceled(ctx.signal)
        const picked =
          opts.table && (target === 'csv' || target === 'json')
            ? out.parts[opts.table - 1] ?? out.parts[0]
            : out.parts[0]
        clipboard.writeText(picked.bytes.toString('utf8'))
        return { status: 'copied' as const, totalParts: out.parts.length, ...(notes.length ? { notes } : {}) }
      } catch (err) {
        const code = err instanceof ConversionError ? err.code : 'unexpected'
        return { status: 'error' as const, code, message: (err as Error).message }
      } finally {
        if (jobId) finishJob(jobId)
      }
    },
  )

  ipcMain.handle(
    'app:convert-save',
    async (
      e,
      {
        base64,
        handle,
        filename,
        source,
        target,
        pdf,
        slides,
        epub,
        metadata,
        toc,
        tocDepth,
        customCss,
        password,
        table,
        documentTheme,
        renderedFormat,
        ocr,
        ocrLanguage,
        read,
        jobId,
        sourceDir,
      }: {
        base64: string
        handle?: string
        filename?: string
        source: SourceFormat
        target: TargetFormat
        pdf?: unknown
        slides?: unknown
        epub?: unknown
        metadata?: unknown
        toc?: unknown
        tocDepth?: unknown
        customCss?: unknown
        password?: unknown
        table?: unknown
        documentTheme?: unknown
        renderedFormat?: unknown
        ocr?: unknown
        ocrLanguage?: unknown
        read?: unknown
        jobId?: string
        sourceDir?: string
      },
    ) => {
      let advice: string | undefined
      // Every other notice (a diagram kept as source, records cut short…)
      // is shown as it is; only page-fit advice is a "try Landscape" tip.
      const notes: string[] = []
      const ctx: ReadContext = {
        onAdvice: (kind, message) => {
          if (kind === 'landscape') advice = message
          else if (!notes.includes(message)) notes.push(message)
        },
        ...(jobId
          ? {
              signal: createJob(jobId),
              onProgress: (stage: string, percent?: number) => {
                if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
              },
            }
          : {}),
      }
      try {
        const opts = conversionOptions(settings.get(), {
          pdf,
          slides,
          epub,
          metadata,
          toc,
          tocDepth,
          customCss,
          password,
          table,
          documentTheme,
          renderedFormat,
          ocr,
          ocrLanguage,
          read,
        })
        const bytes = await inputBytes({ base64, handle })
        ctx.sourceDir = folderOf(handle)
        const out = await runConversion(bytes, filename, source, target, opts, ctx)
        const selectedParts =
          opts.table && (target === 'csv' || target === 'json')
            ? out.parts[opts.table - 1]
              ? [{ suffix: '', bytes: out.parts[opts.table - 1].bytes }]
              : out.parts
            : out.parts
        const defaultPath = defaultSavePath(sourceDir, baseName(filename) + EXTENSIONS[target])
        const filePath = await pickSavePath(e.sender, defaultPath, [FILTERS[target]])
        if (!filePath) return { status: 'canceled' as const }
        rememberSaveDir(filePath)
        const ext = filePath.match(/\.[^.\\/]+$/)?.[0] ?? ''
        const stem = ext ? filePath.slice(0, -ext.length) : filePath
        const targets = selectedParts.map((part) => (part.suffix ? `${stem}${part.suffix}${ext}` : filePath))
        // Every file this save would write, checked before the first is.
        for (const p of targets) await refuseOriginal(p)
        const paths: string[] = []
        for (const [i, part] of selectedParts.entries()) {
          // A multi-table csv/json writes N files; a cancel that lands mid-loop
          // used to write the rest anyway.
          throwIfCanceled(ctx.signal)
          const p = targets[i]
          await writeFile(p, part.bytes)
          paths.push(p)
        }
        return {
          status: 'saved' as const,
          path: paths[0],
          paths,
          ...outputMeta(target, selectedParts),
          advice,
          ...(notes.length ? { notes } : {}),
        }
      } catch (err) {
        const code = err instanceof ConversionError ? err.code : 'unexpected'
        return { status: 'error' as const, code, message: (err as Error).message }
      } finally {
        if (jobId) finishJob(jobId)
      }
    },
  )

  ipcMain.handle(
    'app:convert-batch',
    async (
      e,
      {
        items,
        target,
        pdf,
        slides,
        epub,
        metadata,
        toc,
        tocDepth,
        customCss,
        password,
        outPattern,
        documentTheme,
        renderedFormat,
        jobId,
        outDir: givenOutDir,
      }: {
        items: BatchItemPayload[]
        target: TargetFormat
        pdf?: unknown
        slides?: unknown
        epub?: unknown
        metadata?: unknown
        toc?: unknown
        tocDepth?: unknown
        customCss?: unknown
        password?: unknown
        outPattern?: unknown
        documentTheme?: unknown
        renderedFormat?: unknown
        jobId?: string
        outDir?: string
      },
    ) => {
      // One copy of the settings for the whole batch, taken before the folder
      // is picked: every row runs with the settings the job started with.
      const snapshot = settings.get()
      let outDir = givenOutDir
      if (!outDir) {
        const pick = await openDialog(e.sender, {
          defaultPath: defaultSaveDir(items[0]?.sourceDir),
          properties: ['openDirectory', 'createDirectory'],
        })
        if (pick.canceled || pick.filePaths.length === 0) return { status: 'canceled' as const }
        outDir = pick.filePaths[0]
      }
      const signal = jobId ? createJob(jobId) : undefined
      const onProgress = (stage: string, percent?: number): void => {
        if (jobId && !e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
      }
      const pattern = typeof outPattern === 'string' && outPattern.trim() ? outPattern.trim() : undefined
      let rows: BatchRow[]
      try {
        // Read inside the loop: a file that has gone costs its own row, with a
        // message naming it, and the rest of the batch carries on.
        rows = await runBatch(
          items,
          target,
          outDir,
          { signal, onProgress },
          async (item, ctx) =>
            runConversion(
              await inputBytes(item),
              item.filename,
              item.source,
              target,
              conversionOptions(snapshot, {
                pdf,
                slides,
                epub,
                metadata,
                toc,
                tocDepth,
                customCss,
                password,
                documentTheme,
                renderedFormat,
                ocr: item.ocr,
                ocrLanguage: item.ocrLanguage,
                read: item.read,
              }),
              { ...ctx, sourceDir: folderOf(item.handle) },
            ),
          { outPattern: pattern },
        )
      } finally {
        if (jobId) finishJob(jobId)
      }
      rememberDir(outDir)
      return { status: 'batch' as const, outDir, rows }
    },
  )

  ipcMain.handle(
    'app:convert-merge',
    async (
      e,
      {
        items,
        target,
        pdf,
        slides,
        documentTheme,
        renderedFormat,
        headings,
        jobId,
      }: { items: BatchItemPayload[]; target: TargetFormat; pdf?: unknown
        slides?: unknown; documentTheme?: unknown; renderedFormat?: unknown; headings?: unknown; jobId?: string },
    ) => {
      if (TABLE_TARGETS.includes(target)) {
        return {
          status: 'error' as const,
          code: 'write-failed',
          message: `Merge cannot target ${target.toUpperCase()} — use batch for table extraction`,
        }
      }
      const snapshot = settings.get()
      const notes: string[] = []
      const onAdvice: ReadContext['onAdvice'] = (_kind, message) => {
        if (!notes.includes(message)) notes.push(message)
      }
      const ctx: ReadContext = jobId
        ? {
            signal: createJob(jobId),
            onProgress: (stage, percent) => {
              if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId, stage, percent })
            },
            onAdvice,
          }
        : { onAdvice }
      try {
        const out = await mergeToTarget(
          await Promise.all(
            items.map(async (item) => {
              const own = conversionOptions(snapshot, { ocr: item.ocr, ocrLanguage: item.ocrLanguage, read: item.read })
              return {
                bytes: await inputBytes(item),
                filename: item.filename,
                source: item.source,
                ocr: own.ocr === true,
                ocrLanguage: own.ocrLanguage,
                read: own.read,
                sourceDir: folderOf(item.handle),
              }
            }),
          ),
          target,
          conversionOptions(snapshot, { pdf, slides, documentTheme, renderedFormat }),
          headings === true,
          ctx,
        )
        const defaultPath = defaultSavePath(
          items[0]?.sourceDir,
          `${baseName(items[0]?.filename)}-merged${EXTENSIONS[target]}`,
        )
        const filePath = await pickSavePath(e.sender, defaultPath, [FILTERS[target]])
        if (!filePath) return { status: 'canceled' as const }
        rememberSaveDir(filePath)
        await refuseOriginal(filePath)
        await writeFile(filePath, out.parts[0].bytes)
        return {
          status: 'saved' as const,
          path: filePath,
          ...outputMeta(target, out.parts),
          ...(notes.length ? { notes } : {}),
        }
      } catch (err) {
        const code = err instanceof ConversionError ? err.code : 'unexpected'
        return { status: 'error' as const, code, message: (err as Error).message }
      } finally {
        if (jobId) finishJob(jobId)
      }
    },
  )

  ipcMain.handle('app:open-about', () => openAboutWindow())
  // The start screen's Sample documents link: the same as the Help menu's item.
  ipcMain.handle('app:request-sample', (_e, { id }: { id: unknown }) => (isSampleId(id) ? openSample(id) : undefined))

  // Settings (spec 5.6): every request checked against the schema in settings.ts.
  // Each conversion above takes a copy when it starts (conversionOptions).
  for (const [channel, handler] of Object.entries(settingsIpcHandlers(settings))) ipcMain.handle(channel, handler)
  settings.onChange((now) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(SETTINGS_IPC_CHANNELS.changed, now)
    }
  })
  // The editor's drawings (spec B11): checked in render-ipc.ts, drawn by the
  // same host and cache as conversions.
  ipcMain.handle('render:block', (_e, req: unknown) => renderForEditor(req, renderHost.render))
  // A copy the editor can show of a TIFF, EMF or WMF picture, made as an HTML conversion makes it.
  ipcMain.handle('picture:preview', (_e, req: unknown) => previewForEditor(req, pictureContext))

  ipcMain.handle('app:reveal', async (_e, { path }: { path: string }) => {
    shell.showItemInFolder(path)
  })
  ipcMain.handle('app:open-path', async (_e, { path }: { path: string }) => {
    await shell.openPath(path)
  })

  ipcMain.handle('app:list-recent', () => recentStore?.list() ?? [])
  ipcMain.handle('app:clear-recent', () => {
    recentStore?.clear()
  })
  ipcMain.handle('app:open-recent', async (_e, { path }: { path: string }) => {
    try {
      return await loadPath(path)
    } catch {
      return null
    }
  })

  ipcMain.handle('app:pick-css-file', async (e) => {
    const pick = await openDialog(e.sender, {
      properties: ['openFile'],
      filters: [{ name: 'CSS stylesheet', extensions: ['css'] }],
    })
    if (pick.canceled || !pick.filePaths[0]) return null
    const css = await readFile(pick.filePaths[0], 'utf8')
    return { path: pick.filePaths[0], css }
  })

  ipcMain.handle('app:pick-image-file', async (e) => {
    const pick = await openDialog(e.sender, {
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
    })
    if (pick.canceled || !pick.filePaths[0]) return null
    const filePath = pick.filePaths[0]
    const bytes = await readFile(filePath)
    const mime = pictureType(bytes) ?? (filePath.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : undefined)
    if (!mime) return null
    return {
      dataUrl: `data:${mime};base64,${bytes.toString('base64')}`,
      alt: baseName(filePath),
    }
  })

  ipcMain.handle(
    'app:count-tables',
    async (_e, req: { base64: string; handle?: string; filename?: string; source: SourceFormat; read?: unknown }) => {
      try {
        const bytes = await inputBytes({ base64: req.base64, handle: req.handle })
        const opts = conversionOptions(settings.get(), { read: req.read })
        const rows = await converter.readRows({ bytes, filename: req.filename }, req.source, { ...opts.read })
        if (rows) return rows.length
        const hub = await converter.read({ bytes, filename: req.filename }, req.source, { ...opts.read })
        return tableGrid(hub.html).length
      } catch {
        return 0
      }
    },
  )

  ipcMain.handle(
    'app:preview-output',
    async (
      e,
      req: {
        base64: string
        handle?: string
        filename?: string
        source: SourceFormat
        target: TargetFormat
        pdf?: unknown
        slides?: unknown
        epub?: unknown
        metadata?: unknown
        toc?: unknown
        tocDepth?: unknown
        customCss?: unknown
        password?: unknown
        documentTheme?: unknown
        renderedFormat?: unknown
        ocr?: unknown
        ocrLanguage?: unknown
        read?: unknown
        jobId?: string
      },
    ) => {
      const notes: string[] = []
      const ctx: ReadContext = {
        onAdvice: (_kind, message) => {
          if (!notes.includes(message)) notes.push(message)
        },
        ...(req.jobId
          ? {
              signal: createJob(req.jobId),
              onProgress: (stage: string, percent?: number) => {
                if (!e.sender.isDestroyed()) e.sender.send('app:progress', { jobId: req.jobId, stage, percent })
              },
            }
          : {}),
      }
      try {
        const opts = conversionOptions(settings.get(), req)
        const bytes = await inputBytes({ base64: req.base64, handle: req.handle })
        ctx.sourceDir = folderOf(req.handle)
        if (req.target === 'epub') {
          const hub = await readForConversion(bytes, req.filename, req.source, opts.ocr === true, ctx, opts.ocrLanguage)
          const withToc = opts.toc ? insertToc(hub.html, { maxDepth: opts.tocDepth }) : hub.html
          const finalDoc = applyMetadata({ ...hub, html: withToc }, opts.metadata)
          const html = renderDocumentShell(finalDoc, {
            target: 'html',
            theme: opts.documentTheme,
            codeColor: opts.codeColor,
            customCss: opts.customCss,
          })
          return {
            ok: true as const,
            preview: { kind: 'html' as const, data: html, ...(notes.length ? { notes } : {}) },
          }
        }
        const out = await runConversion(bytes, req.filename, req.source, req.target, opts, ctx)
        if (req.target === 'pdf' || req.target === 'azw4') {
          const rendered = await rasterizePdfPreview(out.parts[0].bytes, { maxPages: 20, scale: 1.5 })
          return {
            ok: true as const,
            preview: {
              kind: 'pages' as const,
              pages: rendered.pages,
              totalPages: rendered.totalPages,
              ...(notes.length ? { notes } : {}),
            },
          }
        }
        if (req.target === 'revealjs') {
          const html = buildStaticSlidesPreview(out.parts[0].bytes.toString('utf8'), { aspect: opts.slides?.aspect })
          return {
            ok: true as const,
            preview: { kind: 'html' as const, data: html, ...(notes.length ? { notes } : {}) },
          }
        }
        if (req.target === 'html') {
          return {
            ok: true as const,
            preview: { kind: 'html' as const, data: out.parts[0].bytes.toString('utf8'), ...(notes.length ? { notes } : {}) },
          }
        }
        return {
          ok: true as const,
          preview: { kind: 'text' as const, data: out.parts[0].bytes.toString('utf8'), ...(notes.length ? { notes } : {}) },
        }
      } catch (err) {
        const code = err instanceof ConversionError ? err.code : 'unexpected'
        return { ok: false as const, code, message: (err as Error).message }
      } finally {
        if (req.jobId) finishJob(req.jobId)
      }
    },
  )

  ipcMain.handle(
    'app:print-output',
    async (
      e,
      req: {
        base64: string
        handle?: string
        filename?: string
        source: SourceFormat
        pdf?: unknown
        metadata?: unknown
        toc?: unknown
        tocDepth?: unknown
        customCss?: unknown
        password?: unknown
        documentTheme?: unknown
        renderedFormat?: unknown
        ocr?: unknown
        ocrLanguage?: unknown
        read?: unknown
      },
    ) => {
      try {
        const opts = conversionOptions(settings.get(), req)
        const bytes = await inputBytes({ base64: req.base64, handle: req.handle })
        const hub = await readForConversion(bytes, req.filename, req.source, opts.ocr === true, { sourceDir: folderOf(req.handle), password: opts.password }, opts.ocrLanguage)
        const withToc = opts.toc ? insertToc(hub.html, { maxDepth: opts.tocDepth }) : hub.html
        const finalDoc = applyMetadata({ ...hub, html: withToc }, opts.metadata)
        const html = renderDocumentShell(finalDoc, {
          target: 'pdf',
          theme: opts.documentTheme,
          codeColor: opts.codeColor,
          customCss: opts.customCss,
        })
        const ok = await printHtml(html, BrowserWindow.fromWebContents(e.sender) ?? mainWindow)
        return { ok }
      } catch (err) {
        return { ok: false, message: (err as Error).message }
      }
    },
  )
}

app.whenReady().then(() => {
  blockHostedFileUrls(session.defaultSession)
  if (isCli) {
    // Headless: no window; hidden printToPDF windows still work.
    // `--help`/`--version` are their own verb; everything else is `convert <args>`.
    runCli(process.argv.slice(process.argv[cliArgIndex] === 'convert' ? cliArgIndex + 1 : cliArgIndex))
      .then((code) => app.exit(code))
      .catch((err) => {
        console.error((err as Error).message)
        app.exit(1)
      })
    return
  }
  electronApp.setAppUserModelId('com.docconversion.app')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  // Read once, here; the first run saves A4 outside the Letter countries.
  const settings = openSettings({
    dir: app.getPath('userData'),
    region: () =>
      regionOf(app.getLocaleCountryCode(), [app.getSystemLocale(), ...app.getPreferredSystemLanguages()]),
    ocrInstalled: (code) => installedCodes().some((c) => c.code === code),
  })
  recentStore = createRecentStore(join(app.getPath('userData'), 'recent.json'))
  registerIpc(settings)
  installAppMenu({
    openAbout: () => void openAboutWindow(),
    openSettings: openSettingsDialog,
    openSample: (id) => void openSample(id),
    printCurrent: () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:print-request')
    },
  })
  createWindow()
  integrateAppImage({
    appImage: process.env.APPIMAGE,
    iconPath: icon,
    productName: PRODUCT_NAME,
    comment: 'Convert documents to PDF, Word, Markdown, HTML, EPUB and more',
    version: app.getVersion(),
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // CLI mode opens (and closes) hidden PDF windows — never quit on their account.
  if (!isCli && process.platform !== 'darwin') app.quit()
})
