import { useEffect, useRef, useState } from 'react'
import {
  appliedOptions,
  appliedReadOptions,
  followSetting,
  sessionStart,
  type ControlInput,
  type SessionStart,
} from './lib/controls'
import { DropZone } from './components/DropZone'
import { createIntake, type LoadedPayload, type PaneSource } from './lib/intake'
import type { Intake } from './lib/intake-types'
import { InputCard } from './components/InputCard'
import { InputList, type ListItem } from './components/InputList'
import { ClipboardPane } from './components/ClipboardPane'
import { OutputPicker } from './components/OutputPicker'
import { ResultView } from './components/ResultView'
import { BatchResults } from './components/BatchResults'
import { SettingsDialog } from './components/SettingsDialog'
import { PreviewModal } from './components/PreviewModal'
import { IconBrand, IconMoon, IconSettings, IconSun, IconSystem } from './components/editor-icons'
import { applyAppTheme, nextAppTheme, themeButtonLabel } from './lib/theme'
import { reorderItems } from './lib/reorder'
import { applyLiveEdit, keepEdits, markDiskState, saveCopyFormat, toRequest, type LiveEdit } from './lib/items'
import { allowedMergeTargets, allowedTargets } from '../../core/target-validity'
import { DEFAULT_SETTINGS } from '../../core/settings'
import { hubFeatures } from '../../core/rendered-blocks'
import type {
  AppTheme,
  BatchRow,
  DocumentMetadata,
  DocumentTheme,
  EpubExportOptions,
  OpenedSample,
  PdfOptions,
  PreviewResult,
  ReadOptions,
  RecentFileEntry,
  RenderedFormat,
  SaveResult,
  Settings,
  SlideOptions,
  SourceFormat,
  TargetFormat,
} from '../../preload/types'

const PANE_HEIGHT = 860

/** Until the saved settings arrive (a moment after the first render), the built-in ones. */
const BUILT_IN_START = sessionStart(DEFAULT_SETTINGS)

function App(): React.JSX.Element {
  const [items, setItems] = useState<ListItem[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [mode, setMode] = useState<'batch' | 'merge'>('batch')
  const [headings, setHeadings] = useState(true)
  const [target, setTarget] = useState<TargetFormat>('pdf')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SaveResult | null>(null)
  const [batch, setBatch] = useState<{ outDir: string; rows: BatchRow[] } | null>(null)
  // The conversion screen's values start from the settings and last this
  // session; a change here is never written back (settings spec 6).
  // Session-persistent so repeated conversions keep the chosen page setup.
  const [appTheme, setAppTheme] = useState<AppTheme>(DEFAULT_SETTINGS.appearance.theme)
  const [pdfOptions, setPdfOptions] = useState<PdfOptions>({ ...BUILT_IN_START.pdf, landscape: 'auto' })
  const [documentTheme, setDocumentTheme] = useState<DocumentTheme>(BUILT_IN_START.documentTheme)
  const [slideOptions, setSlideOptions] = useState<SlideOptions>({ splitOn: 'auto', theme: BUILT_IN_START.slideTheme })
  const [epubOptions, setEpubOptions] = useState<EpubExportOptions>({ splitOn: 'auto', includeCover: true })
  const [metadata, setMetadata] = useState<DocumentMetadata>({})
  const [toc, setToc] = useState(false)
  const [tocDepth, setTocDepth] = useState(3)
  const [customCss, setCustomCss] = useState<string | undefined>(undefined)
  const [customCssName, setCustomCssName] = useState<string | undefined>(undefined)
  const [outPattern, setOutPattern] = useState('')
  const [tableCount, setTableCount] = useState(0)
  const [selectedTable, setSelectedTable] = useState(0)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>([])
  // Diagrams as SVG or PNG (spec B4).
  const [renderedFormat, setRenderedFormat] = useState<RenderedFormat>(BUILT_IN_START.renderedFormat)
  const [ocrLanguage, setOcrLanguage] = useState(BUILT_IN_START.ocrLanguage)
  // The last reading choices made this session: the defaults for inputs added later.
  const [readDefaults, setReadDefaults] = useState<ReadOptions>(BUILT_IN_START.read)
  /** The settings the screen's values were last started from. */
  const startRef = useRef<SessionStart>(BUILT_IN_START)
  const [progress, setProgress] = useState<{ stage: string; percent?: number } | null>(null)
  /** What stopping the current job means: a paste keeps what it has fetched. */
  const [cancelLabel, setCancelLabel] = useState('Cancel')
  const [notice, setNotice] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** "Your settings file could not be read and was reset.": up until the dialog has been seen. */
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null)
  const jobRef = useRef<string | null>(null)
  /** Set by the mounted edit pane; null whenever no pane is on screen. */
  const liveRef = useRef<(() => LiveEdit) | null>(null)
  const lastKindRef = useRef<'save' | 'copy'>('save')
  /** The current list, for the window-focus listener, which outlives any one render. */
  const itemsRef = useRef<ListItem[]>(items)
  itemsRef.current = items

  useEffect(() => {
    return window.api.onProgress((p) => {
      if (p.jobId === jobRef.current) setProgress({ stage: p.stage, percent: p.percent })
    })
  }, [])

  useEffect(() => {
    applyAppTheme(appTheme)
  }, [appTheme])

  // The saved settings, now and whenever they change: each screen value still
  // at the old setting follows; one changed this session stays as it is.
  useEffect(() => {
    let live = true
    const adopt = (settings: Settings): void => {
      if (!live) return
      const before = startRef.current
      const after = sessionStart(settings)
      startRef.current = after
      setAppTheme(settings.appearance.theme)
      setPdfOptions((p) => ({
        ...p,
        pageSize: followSetting(p.pageSize, before.pdf.pageSize, after.pdf.pageSize),
        scale: followSetting(p.scale, before.pdf.scale, after.pdf.scale),
        headerFooter: followSetting(p.headerFooter ?? false, before.pdf.headerFooter, after.pdf.headerFooter),
      }))
      setDocumentTheme((t) => followSetting(t, before.documentTheme, after.documentTheme))
      setSlideOptions((s) => ({
        ...s,
        theme: followSetting(s.theme ?? before.slideTheme, before.slideTheme, after.slideTheme),
      }))
      setRenderedFormat((f) => followSetting(f, before.renderedFormat, after.renderedFormat))
      setOcrLanguage((l) => followSetting(l, before.ocrLanguage, after.ocrLanguage))
      setReadDefaults((d) => ({
        ...d,
        transcriptTimestamps: followSetting(d.transcriptTimestamps, before.read.transcriptTimestamps, after.read.transcriptTimestamps),
        sqliteViews: followSetting(d.sqliteViews, before.read.sqliteViews, after.read.sqliteViews),
      }))
    }
    void window.api.getSettings().then(adopt, () => {})
    const stop = window.api.onSettingsChanged(adopt)
    return () => {
      live = false
      stop()
    }
  }, [])

  // Settings… in the menu and Cmd/Ctrl+, (an accelerator, so it works from the
  // editor too); the start screen's link and the header's gear call the same.
  useEffect(() => window.api.onOpenSettings(() => setSettingsOpen(true)), [])
  // Help → Sample Documents. Through a ref: the listener outlives every render.
  const openSampleRef = useRef(openSample)
  openSampleRef.current = openSample
  useEffect(() => window.api.onOpenSample((s) => void openSampleRef.current(s)), [])
  // Main gives the notice once; it stays on screen until the dialog is closed.
  useEffect(() => {
    void window.api.settingsNotice().then((n) => n && setSettingsNotice(n), () => {})
  }, [])
  useEffect(() => {
    void window.api.listRecent?.().then((list) => setRecentFiles(list ?? []), () => {})
  }, [items.length])
  // Count tables when CSV/JSON is selected for a single input.
  useEffect(() => {
    if ((target !== 'csv' && target !== 'json') || items.length !== 1) {
      setTableCount(0)
      setSelectedTable(0)
      return
    }
    const item = items[0]
    let live = true
    void window.api
      .countTables?.({
        base64: item.handle ? '' : (item.base64 ?? ''),
        handle: item.handle,
        filename: item.filename,
        source: item.source,
        read: appliedReadOptions(item.source, item.read),
      })
      .then((n) => {
        if (live) {
          setTableCount(n)
          if (n <= 1) setSelectedTable(0)
        }
      }, () => {})
    return () => {
      live = false
    }
  }, [target, items])

  function closeSettings(): void {
    setSettingsOpen(false)
    setSettingsNotice(null)
  }

  const editingItem = editingId !== null ? (items.find((i) => i.id === editingId) ?? null) : null

  /**
   * Write the open pane's content into the list.
   *
   * The editor's content exists only inside the pane, and the pane is
   * unmounted whenever a result is on screen. A conversion used to read the
   * edits out for its request and never store them, so dismissing the result
   * rebuilt the pane from the ORIGINAL text - and the next conversion quietly
   * produced that original. Canceling the save dialog lost edits the same way.
   *
   * The pane is read here, outside any state updater, and the updater itself
   * is pure: updaters run twice under StrictMode and must not have effects.
   */
  function commitLive(): void {
    const live = liveRef.current?.() ?? null
    if (live !== null) setItems((prev) => applyLiveEdit(prev, live))
  }

  /** Commit the pane's edits and close it. */
  function closePane(): void {
    commitLive()
    setEditingId(null)
    window.api.resizeContent({ reset: true })
  }

  /**
   * Every result goes through these two. Showing one unmounts the pane, so the
   * edits are stored first - whatever the result is: saved, copied, canceled
   * or failed, from a conversion or from a URL that would not load.
   */
  function showResult(res: SaveResult): void {
    commitLive()
    setResult(res)
  }

  function showBatch(b: { outDir: string; rows: BatchRow[] }): void {
    commitLive()
    setBatch(b)
  }

  /** Adding an input while the pane is open silently commits the current edits (spec F0). */
  function addItem(item: Omit<ListItem, 'id'>, edit = false): void {
    const id = crypto.randomUUID()
    const live = liveRef.current?.() ?? null
    // Clipboard and URL input arrive as hub html, read by no reader here.
    const features = item.html !== undefined && item.features === undefined ? { features: hubFeatures(item.html) } : {}
    setItems((prev) => [...applyLiveEdit(prev, live), { ...item, ...features, id }])
    setResult(null)
    setBatch(null)
    if (edit) {
      setEditingId(id)
      window.api.resizeContent({ height: PANE_HEIGHT })
    } else if (editingId !== null) {
      setEditingId(null)
      window.api.resizeContent({ reset: true })
    }
  }

  function onLoaded(p: LoadedPayload): void {
    addItem({
      label: p.filename ?? 'Pasted text',
      filename: p.filename ?? 'document',
      source: p.detected,
      imageMode: 'embed',
      base64: p.base64,
      sourceDir: p.sourceDir,
      handle: p.handle,
      jsonTable: p.jsonTable,
      viewCount: p.viewCount,
      features: p.features,
      read: readDefaults,
    })
  }

  /**
   * A sample document, as an untitled copy: no handle and no folder, so it is
   * never re-read from, watched on or saved beside the shipped file. A text
   * document (the Markdown samples) opens in the editor; anything else is
   * added the way the same file dropped here would be (the SVG sample).
   */
  async function openSample(s: OpenedSample): Promise<void> {
    if (busy) return
    if ('error' in s) {
      setNotice(s.error)
      return
    }
    if (s.detected.kind !== 'ok') return
    const label = `${s.name} (sample, untitled)`
    const source = s.detected.format
    if (source === 'image' || source === 'svg') {
      addItem({ label, filename: s.filename, source, imageMode: 'embed', base64: s.base64, features: s.detected.features, read: readDefaults })
      return
    }
    const result = await withJob((jobId) => window.api.fileToHtml({ base64: s.base64, filename: s.filename, source, read: appliedReadOptions(source, readDefaults), jobId }))
    if (result.kind !== 'ok') {
      setNotice(result.message)
      return
    }
    addItem({ label, filename: s.filename, source, imageMode: 'embed', html: result.html, features: result.features, read: readDefaults }, true)
    if (result.notice) setNotice(result.notice)
  }

  /** A reading choice for one input; remembered as the session's default. */
  function setRead(id: string, patch: ReadOptions): void {
    setReadDefaults((d) => ({ ...d, ...patch }))
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, read: { ...i.read, ...patch } } : i)))
  }

  function onClipboard(html: string, source: PaneSource = { label: 'Clipboard', filename: 'Clipboard' }): void {
    addItem({ ...source, source: 'html', imageMode: 'embed', html }, true)
  }

  async function onUrl(url: string): Promise<void> {
    setBusy(true)
    setCancelLabel('Cancel')
    const jobId = crypto.randomUUID()
    jobRef.current = jobId
    try {
      const res = await window.api.loadUrl({ url, jobId })
      if (res.kind === 'html') {
        const filename = res.title?.trim() || new URL(url).hostname
        addItem({ label: url, filename, source: 'html', imageMode: 'embed', html: res.html }, true)
        // Its web pictures left as their description (Settings → Web turns fetching off).
        if (res.notice) setNotice(res.notice)
      } else if (res.kind === 'file') {
        if (res.detected.kind === 'ok') {
          onLoaded({ filename: res.filename, base64: res.base64, detected: res.detected.format })
        } else if (res.detected.kind === 'archive') {
          for (const entry of await window.api.expandArchive({ base64: res.base64, filename: res.filename })) {
            if (entry.detected.kind === 'ok') {
              onLoaded({ filename: entry.filename, base64: entry.base64, detected: entry.detected.format })
            }
          }
        } else {
          showResult({ status: 'error', code: 'unsupported', message: res.detected.reason })
        }
      } else {
        showResult({ status: 'error', code: res.code, message: res.message })
      }
    } finally {
      jobRef.current = null
      setProgress(null)
      setBusy(false)
    }
  }

  const intakeCore = createIntake({
    onLoaded,
    onClipboard,
    onUrl: (url) => void onUrl(url),
    onNotice: setNotice,
    // Stopping a paste skips the images still downloading; what has arrived is kept.
    runPasteJob: (work) => withJob(work, 'Skip remaining images'),
  })
  const intake: Intake = { ...intakeCore, submitUrl: (url) => void onUrl(url) }
  // Files dropped on the dock icon or opened with the app: those from before
  // the page mounted, then each as it comes. Through a ref, as samples are.
  const acceptOpenedRef = useRef(intakeCore.acceptOpened)
  acceptOpenedRef.current = intakeCore.acceptOpened
  useEffect(() => {
    void window.api.takeOpenedFiles().then((o) => acceptOpenedRef.current(o), () => {})
    return window.api.onFilesOpened((o) => void acceptOpenedRef.current(o))
  }, [])

  function reset(): void {
    if (editingId !== null || items.some((i) => i.html !== undefined)) window.api.resizeContent({ reset: true })
    setItems([])
    setEditingId(null)
    setResult(null)
    setBatch(null)
    // A notice describes the inputs that were just cleared ("skipped 2
    // unsupported"); left up, it reappeared on the empty drop zone.
    setNotice(null)
  }

  /** The list as it should be converted: with the pane's live edits in it. */
  function currentItems(): ListItem[] {
    return applyLiveEdit(items, liveRef.current?.() ?? null)
  }

  /**
   * See whether any file open in the pane has been written since it was read.
   *
   * Edits win: nothing is reloaded here. The item is only flagged, and the
   * notice it raises offers the reload. An input that is NOT open in the pane
   * needs no check - it is read from disk again at every conversion.
   */
  async function checkDisk(): Promise<void> {
    for (const item of itemsRef.current) {
      if (item.html === undefined || item.handle === undefined || item.diskStamp === undefined) continue
      const stamp = await window.api.fileStamp(item.handle)
      setItems((prev) => {
        const next = prev.map((i) => (i.id === item.id ? markDiskState(i, stamp) : i))
        return next.some((n, k) => n !== prev[k]) ? next : prev
      })
    }
  }

  // Coming back to the window is when a file is most likely to have changed:
  // the user went to another program to edit it.
  useEffect(() => {
    const onFocus = (): void => void checkDisk()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
    // checkDisk reads only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Replace an edited input with the file as it is on disk now. Discards the edits. */
  async function reloadFromDisk(id: string): Promise<void> {
    const item = items.find((i) => i.id === id)
    if (!item?.handle) return
    const result = await withJob((jobId) =>
      window.api.fileToHtml({
        base64: '',
        handle: item.handle,
        filename: item.filename,
        source: item.source,
        ocr: item.source === 'image' && item.imageMode === 'ocr',
        ocrLanguage,
        read: appliedReadOptions(item.source, item.read),
        jobId,
      }),
    )
    if (result.kind !== 'ok') {
      setNotice(result.message)
      return
    }
    // `rev` rebuilds the editor: it reads its content once, when it mounts.
    setItems((prev) =>
      prev.map((i) =>
        i.id === id
          ? { ...i, html: result.html, diskStamp: result.stamp, staleStamp: undefined, rev: (i.rev ?? 0) + 1, limited: result.limited, features: result.features }
          : i,
      ),
    )
    if (result.notice) setNotice(result.notice)
  }

  async function withJob<T>(fn: (jobId: string) => Promise<T>, label = 'Cancel'): Promise<T> {
    setBusy(true)
    setCancelLabel(label)
    const jobId = crypto.randomUUID()
    jobRef.current = jobId
    try {
      return await fn(jobId)
    } finally {
      jobRef.current = null
      setProgress(null)
      setBusy(false)
    }
  }

  async function run(kind: 'save' | 'copy', forceOcr = false, password?: string): Promise<void> {
    const list = currentItems()
    if (list.length === 0) return
    lastKindRef.current = kind
    const extra = {
      ...(epubOptions.splitOn !== 'auto' || epubOptions.includeCover === false ? { epub: epubOptions } : {}),
      ...(metadata.title || metadata.author || metadata.language ? { metadata } : {}),
      ...(toc ? { toc: true, tocDepth } : {}),
      ...(customCss ? { customCss } : {}),
      ...(password ? { password } : {}),
    }
    if (list.length === 1) {
      const req = toRequest(list[0], ocrLanguage)
      if (forceOcr) req.ocr = true
      await withJob(async (jobId) => {
        const payload = {
          ...req,
          target,
          ...extra,
          ...(selectedTable > 0 && (target === 'csv' || target === 'json') ? { table: selectedTable } : {}),
          ...appliedOptions(target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
          jobId,
        }
        const res =
          kind === 'save' ? await window.api.convertAndSave(payload) : await window.api.convertAndCopy(payload)
        showResult(res)
      })
      return
    }
    if (mode === 'merge') {
      await withJob(async (jobId) => {
        const res = await window.api.convertMerge({
          items: list.map((i) => toRequest(i, ocrLanguage)),
          target,
          ...extra,
          ...appliedOptions(target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
          headings,
          jobId,
        })
        showResult(res)
      })
      return
    }
    await withJob(async (jobId) => {
      const res = await window.api.convertBatch({
        items: list.map((i) => toRequest(i, ocrLanguage)),
        target,
        ...extra,
        ...(outPattern.trim() ? { outPattern: outPattern.trim() } : {}),
        ...appliedOptions(target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
        jobId,
      })
      if (res.status === 'batch') showBatch({ outDir: res.outDir, rows: res.rows })
    })
  }

  async function runPreview(): Promise<void> {
    const list = currentItems()
    if (list.length !== 1 || busy) return
    const req = toRequest(list[0], ocrLanguage)
    await withJob(async (jobId) => {
      const res = await window.api.previewOutput({
        ...req,
        target,
        ...(epubOptions.splitOn !== 'auto' || epubOptions.includeCover === false ? { epub: epubOptions } : {}),
        ...(metadata.title || metadata.author || metadata.language ? { metadata } : {}),
        ...(toc ? { toc: true, tocDepth } : {}),
        ...(customCss ? { customCss } : {}),
        ...appliedOptions(target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
        jobId,
      })
      if (res.ok) setPreview(res.preview)
      else showResult({ status: 'error', code: res.code, message: res.message })
    })
  }

  async function runPrint(): Promise<void> {
    const list = currentItems()
    if (list.length !== 1 || busy) return
    const req = toRequest(list[0], ocrLanguage)
    const res = await window.api.printOutput({
      ...req,
      ...(metadata.title || metadata.author || metadata.language ? { metadata } : {}),
      ...(toc ? { toc: true, tocDepth } : {}),
      ...(customCss ? { customCss } : {}),
      ...appliedOptions('pdf', controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
    })
    if (!res.ok && res.message) setNotice(res.message)
  }

  async function pickCss(): Promise<void> {
    const picked = await window.api.pickCssFile()
    if (!picked) return
    setCustomCss(picked.css)
    setCustomCssName(picked.path.split(/[\\/]/).pop() ?? 'custom.css')
  }

  async function openRecentFile(path: string): Promise<void> {
    const loaded = await window.api.openRecent(path)
    if (!loaded || loaded.length === 0) {
      setNotice(`Could not open ${path.split(/[\\/]/).pop() ?? path}.`)
      return
    }
    for (const item of loaded) {
      if (item.detected.kind === 'ok') {
        onLoaded({
          filename: item.filename,
          base64: item.base64,
          detected: item.detected.format,
          sourceDir: item.sourceDir,
          handle: item.handle,
          jsonTable: item.detected.jsonTable,
          viewCount: item.detected.viewCount,
          features: item.detected.features,
        })
      }
    }
  }

  async function clearRecentFiles(): Promise<void> {
    await window.api.clearRecent()
    setRecentFiles([])
  }

  /**
   * Ctrl+S on a file open in the pane: a copy, in the file's own format, saved
   * through the save dialog. The dialog opens on a free name (notes-1.md) and
   * will not take the original: a conversion keeps only what the reader
   * understood, so saving over the file would lose the rest of it.
   */
  async function saveCopy(): Promise<void> {
    // Only while the pane is on screen: a result or Settings in front of it means
    // there is nothing open to save.
    if (busy || editingId === null || result !== null || batch !== null || settingsOpen) return
    const item = currentItems().find((i) => i.id === editingId)
    const format = item ? saveCopyFormat(item) : null
    if (!item || !format) return
    if ('refused' in format) {
      setNotice(format.refused)
      return
    }
    lastKindRef.current = 'save'
    await withJob(async (jobId) => {
      const res = await window.api.convertAndSave({
        ...toRequest(item, ocrLanguage),
        target: format.target,
        ...appliedOptions(format.target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
        jobId,
      })
      showResult(res)
    })
  }
  const saveCopyRef = useRef(saveCopy)
  saveCopyRef.current = saveCopy
  const openFilesRef = useRef(() => {
    if (!busy && !settingsOpen) void intake.openDialog()
  })
  openFilesRef.current = () => {
    if (!busy && !settingsOpen) void intake.openDialog()
  }

  const printRef = useRef(runPrint)
  printRef.current = runPrint
  useEffect(() => window.api.onPrintRequest?.(() => void printRef.current()), [])

  const runRef = useRef(run)
  runRef.current = run

  // Ctrl+S (save a copy), Ctrl+O (open files), Ctrl+Enter (convert), Ctrl+Shift+C (convert to clipboard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()
      if (!e.shiftKey && key === 's') {
        e.preventDefault()
        void saveCopyRef.current()
      } else if (!e.shiftKey && key === 'o') {
        e.preventDefault()
        openFilesRef.current()
      } else if (!e.shiftKey && key === 'enter') {
        if (!busy && !settingsOpen && !preview && itemsRef.current.length > 0) {
          e.preventDefault()
          void runRef.current('save')
        }
      } else if (e.shiftKey && key === 'c') {
        const el = document.activeElement as HTMLElement | null
        const hasSelection = (window.getSelection()?.toString() ?? '').length > 0
        if (!hasSelection && !el?.closest('input, textarea') && !busy && !settingsOpen && !preview && itemsRef.current.length === 1) {
          e.preventDefault()
          void runRef.current('copy')
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, settingsOpen, preview])

  async function retryRow(index: number): Promise<void> {
    if (!batch) return
    const item = items[index]
    if (!item) return
    const outDir = batch.outDir
    await withJob(async (jobId) => {
      const res = await window.api.convertBatch({
        items: [toRequest(item, ocrLanguage)],
        target,
        ...appliedOptions(target, controlInputs, { pdf: pdfOptions, slides: slideOptions, documentTheme, renderedFormat }),
        jobId,
        outDir,
      })
      if (res.status === 'batch') {
        setBatch((prev) =>
          prev ? { ...prev, rows: prev.rows.map((r, i) => (i === index ? res.rows[0] : r)) } : prev,
        )
      }
    })
  }

  function retryWithOcr(): void {
    setResult(null)
    void run(lastKindRef.current, true)
  }

  function retryWithPassword(password: string): void {
    setResult(null)
    void run(lastKindRef.current, false, password)
  }

  function updateItem(id: string, patch: Partial<ListItem>): void {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  }

  function moveItem(id: string, dir: -1 | 1): void {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === id)
      const to = idx + dir
      if (idx < 0 || to < 0 || to >= prev.length) return prev
      const next = [...prev]
      ;[next[idx], next[to]] = [next[to], next[idx]]
      return next
    })
  }

  function reorderList(fromIndex: number, toIndex: number): void {
    setItems((prev) => reorderItems(prev, fromIndex, toIndex))
  }

  function removeItem(id: string): void {
    if (editingId === id) {
      setEditingId(null)
      window.api.resizeContent({ reset: true })
    }
    setItems((prev) => prev.filter((i) => i.id !== id))
  }

  /**
   * Open an input in the edit pane.
   *
   * Clipboard and URL input already carry hub HTML, so they open immediately.
   * A dropped file does not: it has to be read first, which is the same read
   * the conversion would do. It can take a moment for a large PDF, so it runs
   * as a cancellable job with progress, like any other conversion.
   */
  async function editItem(id: string): Promise<void> {
    if (editingId !== null) closePane()
    const item = currentItems().find((i) => i.id === id)
    if (!item) return

    if (item.html === undefined) {
      if (item.base64 === undefined) return
      const result = await withJob((jobId) =>
        window.api.fileToHtml({
          // A file on disk is read again here, so the pane opens on what the
          // file holds now rather than on what it held when it was added.
          base64: item.handle !== undefined ? '' : item.base64!,
          handle: item.handle,
          filename: item.filename,
          source: item.source,
          ocr: item.source === 'image' && item.imageMode === 'ocr',
          ocrLanguage,
          read: appliedReadOptions(item.source, item.read),
          jobId,
        }),
      )
      if (result.kind !== 'ok') {
        setNotice(result.message)
        return
      }
      // The stamp is what a later change on disk is measured against.
      setItems((prev) =>
        prev.map((i) => (i.id === id ? { ...i, html: result.html, diskStamp: result.stamp, limited: result.limited, features: result.features } : i)),
      )
      if (result.notice) setNotice(result.notice)
    }
    setEditingId(id)
    window.api.resizeContent({ height: PANE_HEIGHT })
  }

  const hasInput = items.length > 0
  const single = items.length === 1 ? items[0] : null
  // `items`, not the live pane: validity depends only on WHETHER an input is
  // html, which opening it in the pane already recorded. Rendering must not
  // read the pane.
  // What the visibility rules (lib/controls.ts) look at, per input.
  const controlInputs: ControlInput[] = items.map((i) => ({
    source: i.source,
    imageMode: i.imageMode,
    jsonTable: i.jsonTable,
    viewCount: i.viewCount,
    features: i.features,
  }))
  const validityInputs = items.map((i) => ({
    format: (i.html !== undefined ? 'html' : i.source) as SourceFormat,
    imageMode: i.imageMode,
  }))
  const allowed =
    items.length > 1 && mode === 'merge' ? allowedMergeTargets(validityInputs) : allowedTargets(validityInputs)
  const restrictor =
    items.find((i) => i.html === undefined && !allowedTargets([{ format: i.source, imageMode: i.imageMode }]).includes(target))
      ?.label ?? 'this input'

  useEffect(() => {
    if (hasInput && !allowed.includes(target)) setTarget(allowed[0] ?? 'pdf')
  }, [hasInput, allowed, target])

  const showResults = result !== null || batch !== null

  function cycleTheme(): void {
    const next = nextAppTheme(appTheme)
    setAppTheme(next)
    void window.api.setSetting('appearance.theme', next)
  }

  return (
    <div className="app">
      <header className="app__header">
        <div className="app__brand">
          <IconBrand size={30} />
          <div className="app__brand-text">
            <div className="app__title-row">
              <h1>Document Converter</h1>
              <span className="app__badge">100% Local · Offline</span>
            </div>
            <p>
              Files, web pages and the clipboard → PDF, Word, Markdown, HTML, EPUB, Kindle and slides.
            </p>
          </div>
        </div>
        <div className="app__header-actions">
          <button
            type="button"
            className="btn btn--icon btn--ghost app__theme-btn"
            aria-label={themeButtonLabel(appTheme)}
            title={themeButtonLabel(appTheme)}
            onClick={cycleTheme}
          >
            {appTheme === 'dark' ? <IconMoon /> : appTheme === 'light' ? <IconSun /> : <IconSystem />}
          </button>
          {/* The start screen has its own Settings link, beside About. */}
          {(hasInput || showResults) && (
            <button
              type="button"
              className="btn btn--icon btn--ghost app__settings"
              aria-label="Settings"
              title="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <IconSettings />
            </button>
          )}
        </div>
      </header>
      <main
        className={`app__main${dragOver ? ' app__main--drag' : ''}`}
        // Drops and pastes work anywhere in the app, not just on the empty drop zone.
        onDragOver={(e) => {
          e.preventDefault()
          if (hasInput) setDragOver(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false)
        }}
        onDrop={(e) => {
          setDragOver(false)
          if (hasInput) void intake.onDrop(e)
        }}
        onPaste={(e) => {
          // Let the editor pane and text fields handle their own pastes.
          const el = e.target as HTMLElement
          if (el.closest('.clip-pane__editor') || el.closest('input')) return
          if (hasInput) void intake.onPaste(e)
        }}
      >
        {!hasInput && !showResults && (
          <DropZone
            intake={intake}
            notice={notice ?? settingsNotice}
            busy={busy}
            onOpenSettings={() => setSettingsOpen(true)}
            recentFiles={recentFiles}
            onOpenRecent={(p) => void openRecentFile(p)}
            onClearRecent={() => void clearRecentFiles()}
          />
        )}
        {hasInput && !showResults && (
          <>
            {editingItem !== null ? (
              <ClipboardPane
                key={`${editingItem.id}:${editingItem.rev ?? 0}`}
                itemId={editingItem.id}
                html={editingItem.html ?? ''}
                sourceLabel={editingItem.label}
                sourceFormat={editingItem.source}
                liveRef={liveRef}
                onReset={() => {
                  if (items.length === 1) reset()
                  else closePane()
                }}
              />
            ) : single ? (
              <InputCard
                filename={single.base64 !== undefined ? single.label : undefined}
                source={single.source}
                onSourceChange={(f) => updateItem(single.id, { source: f })}
                onReset={reset}
                imageMode={single.imageMode}
                onImageModeChange={(m) => updateItem(single.id, { imageMode: m })}
                ocrLanguage={ocrLanguage}
                onOcrLanguageChange={setOcrLanguage}
                onEdit={() => void editItem(single.id)}
                jsonTable={single.jsonTable}
                viewCount={single.viewCount}
                read={single.read}
                onReadChange={(patch) => setRead(single.id, patch)}
                edited={single.html !== undefined}
                editedLimited={single.html !== undefined && single.limited === true}
              />
            ) : (
              <InputList
                items={items}
                mode={mode}
                headings={headings}
                onModeChange={setMode}
                onHeadingsChange={setHeadings}
                onMove={moveItem}
                onReorder={reorderList}
                onRemove={removeItem}
                onEdit={editItem}
                onImageModeChange={(id, m) => updateItem(id, { imageMode: m })}
                onReadChange={setRead}
                onAddFile={() => void intake.openDialog()}
                onAddClipboard={() => void intake.pasteFromClipboard()}
                onClear={reset}
              />
            )}
            {notice && (
              <p className="app__notice" role="alert">
                {notice}
              </p>
            )}
            {/*
              Edits win. A file open in the pane is never re-read behind the
              user's back; this says the disk has moved on and leaves the
              choice with them. Reloading discards the edits, so it is asked,
              not assumed.
            */}
            {items
              .filter((i) => i.staleStamp !== undefined)
              .map((i) => (
                <div className="app__notice app__notice--action" role="alert" key={i.id}>
                  <span>{i.label} changed on disk. Reload? Your edits are kept until you do.</span>
                  <button className="btn btn--mini" disabled={busy} onClick={() => void reloadFromDisk(i.id)}>
                    Reload from disk
                  </button>
                  <button
                    className="btn btn--mini"
                    disabled={busy}
                    onClick={() => setItems((prev) => prev.map((x) => (x.id === i.id ? keepEdits(x) : x)))}
                  >
                    Keep my edits
                  </button>
                </div>
              ))}
            <OutputPicker
              target={target}
              onTargetChange={setTarget}
              onConvert={() => run('save')}
              onCopy={() => run('copy')}
              onPreview={() => void runPreview()}
              busy={busy}
              pdfOptions={pdfOptions}
              slideOptions={slideOptions}
              onSlideOptionsChange={setSlideOptions}
              onPdfOptionsChange={setPdfOptions}
              epubOptions={epubOptions}
              onEpubOptionsChange={setEpubOptions}
              metadata={metadata}
              onMetadataChange={setMetadata}
              toc={toc}
              onTocChange={setToc}
              tocDepth={tocDepth}
              onTocDepthChange={setTocDepth}
              customCssName={customCssName}
              onPickCustomCss={() => void pickCss()}
              onClearCustomCss={() => {
                setCustomCss(undefined)
                setCustomCssName(undefined)
              }}
              outPattern={outPattern}
              onOutPatternChange={setOutPattern}
              tableCount={tableCount}
              selectedTable={selectedTable}
              onSelectedTableChange={setSelectedTable}
              documentTheme={documentTheme}
              onDocumentThemeChange={setDocumentTheme}
              renderedFormat={renderedFormat}
              onRenderedFormatChange={setRenderedFormat}
              allowed={allowed}
              inputs={controlInputs}
              restrictionLabel={restrictor}
              copyHidden={items.length > 1}
              compact={editingItem !== null}
            />
            {items.length === 1 && (
              <div className="add-row">
                <span>Drop or paste more to convert several at once:</span>
                <button className="btn btn--mini" onClick={() => void intake.openDialog()}>
                  Add files…
                </button>
                <button className="btn btn--mini" onClick={() => void intake.pasteFromClipboard()}>
                  Add from clipboard
                </button>
              </div>
            )}
          </>
        )}
        {/*
          Conversion progress and its result change with no visible focus move,
          so without a live region a screen-reader user presses Convert and
          hears nothing at all — not while it runs, and not when it finishes.
          Polite, so an announcement waits for a pause rather than cutting over
          whatever the user is reading.
        */}
        {busy && progress && (
          <div className="progress" role="status" aria-live="polite">
            <div className="progress__body">
              <div className="progress__head">
                <span className="progress__stage">{progress.stage}</span>
                {progress.percent != null && (
                  <span className="progress__pct">{Math.round(progress.percent)}%</span>
                )}
              </div>
              <div
                className="progress__track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent != null ? Math.round(progress.percent) : undefined}
              >
                <div
                  className={`progress__fill${progress.percent == null ? ' progress__fill--indeterminate' : ''}`}
                  style={progress.percent != null ? { width: `${Math.min(100, Math.max(0, Math.round(progress.percent)))}%` } : undefined}
                />
              </div>
            </div>
            <button className="btn btn--mini" onClick={() => jobRef.current && window.api.cancel(jobRef.current)}>
              {cancelLabel}
            </button>
          </div>
        )}
        {result && (
          <ResultView
            result={result}
            ocrLanguage={ocrLanguage}
            onDone={() => {
              setResult(null)
              void checkDisk()
            }}
            onOcrRetry={retryWithOcr}
            onPasswordRetry={retryWithPassword}
          />
        )}
        {batch && <BatchResults outDir={batch.outDir} rows={batch.rows} onRetry={retryRow} onDone={reset} />}
      </main>
      {preview && (
        <PreviewModal
          preview={preview}
          title={single?.label ?? 'Document'}
          onClose={() => setPreview(null)}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          onClose={closeSettings}
          notice={settingsNotice}
          // The screen's OCR language named a pack just removed: back to the setting
          // (English, if that was the one removed).
          onOcrPackRemoved={(code) => setOcrLanguage((l) => (l === code ? startRef.current.ocrLanguage : l))}
        />
      )}
    </div>
  )
}

export default App
