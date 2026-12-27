/**
 * UI state checks, against the real app.
 *
 * These are the bugs a unit test cannot see, because each one lives in what the
 * window does BETWEEN two conversions:
 *
 *   - a file changed on disk was converted from the bytes read when it was added
 *   - edits made in the pane were thrown away when a result was dismissed
 *   - a file that had been deleted converted anyway, from those same old bytes
 *
 * The app is driven over the Chrome DevTools Protocol and every conversion goes
 * to the clipboard, which needs no save dialog, and is read back from there.
 *
 *   npm run build && npm run test:ui
 *
 * On Linux the app runs under `xvfb-run` when it is installed, so it opens no
 * window and uses that server's clipboard rather than yours. Anywhere else it
 * runs on the real desktop and WILL overwrite the clipboard.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PORT = 9455
/** Lines colored past the screen, above and below (COLOR_MARGIN_LINES in lib/code-color.ts). */
const COLOR_MARGIN_LINES = 150
const { default: electron } = await import('electron')
const work = mkdtempSync(join(tmpdir(), 'docconv-ui-'))
const profile = mkdtempSync(join(tmpdir(), 'docconv-ui-profile-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const MAIN_INSPECT_PORT = 9456
// --inspect opens the MAIN process to the Node inspector: window titles live
// there, not in any page the DevTools protocol can see.
const appArgs = [`--inspect=${MAIN_INSPECT_PORT}`, ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`]
const headless = process.platform === 'linux' && spawnSync('which', ['xvfb-run']).status === 0
// Its own process group: xvfb-run is a shell script, and signaling only it
// leaves Electron and the X server behind.
const spawnApp = () =>
  headless
    ? spawn('xvfb-run', ['-a', electron, ...appArgs], { stdio: 'ignore', detached: true })
    : spawn(electron, appArgs, { stdio: 'ignore' })
let app = spawnApp()

let failures = 0
/** Quit the app and wait until it, and every process it started, has gone. */
async function stopApp() {
  const exited = app.exitCode !== null ? Promise.resolve() : new Promise((r) => app.once('exit', r))
  try {
    if (headless) process.kill(-app.pid, 'SIGTERM')
    else app.kill()
  } catch {
    /* already gone */
  }
  // Wait for it to go before removing its profile: Electron writes to the
  // profile on the way out, and recreated a folder that was deleted under it.
  await Promise.race([exited, sleep(5000)])
  // Electron's helper processes outlive the one that was waited on, and one
  // of them rewrote the profile after it had been removed. Signal 0 only asks
  // whether anything in the group is left; it throws once nothing is.
  for (let i = 0; headless && i < 50; i++) {
    try {
      process.kill(-app.pid, 0)
    } catch {
      break
    }
    await sleep(100)
  }
  // And until nothing answers on its ports, so a restart can have them.
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/json`)
      await sleep(100)
    } catch {
      break
    }
  }
}
async function finish(code) {
  await stopApp()
  // Never let tidying up turn a pass into a failure.
  for (const dir of [work, profile]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (err) {
      console.log(`note  could not remove ${dir}: ${err.message}`)
    }
  }
  process.exit(code)
}
const watchdog = setTimeout(() => {
  console.log('FAIL  timed out')
  void finish(1)
}, 420_000)

/* ---------------------------- a minimal CDP client ---------------------------- */

let ws
let seq = 0
const pending = new Map()
/** Find the app's page and talk to it. Run again after a restart. */
async function connect() {
  let page
  for (let i = 0; i < 80 && !page; i++) {
    await sleep(250)
    try {
      page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page')
    } catch {
      /* not listening yet */
    }
  }
  if (!page) {
    console.log('FAIL  the app did not start (run `npm run build` first)')
    await finish(1)
  }
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d)
      pending.delete(d.id)
    }
  }
  // The checks run on a real desktop, where another window may hold the
  // keyboard focus; the page then gets no focus events (the language picker
  // fills its list on focus) and the checks depended on what else was open.
  // Chromium's focus emulation has the page behave as the focused window.
  await new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } }))
  })
}
await connect()
async function js(expression) {
  const id = ++seq
  const res = await new Promise((r) => {
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  })
  if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails).slice(0, 400))
  return res.result?.result?.value
}
async function waitFor(expression, what) {
  for (let i = 0; i < 100; i++) {
    if (await js(expression)) return
    await sleep(100)
  }
  throw new Error(`never happened: ${what}`)
}
/** A one-off DevTools-protocol session on any target (a page, or the main process). */
async function session(wsUrl) {
  const sock = new WebSocket(wsUrl)
  await new Promise((r, j) => {
    sock.onopen = r
    sock.onerror = j
  })
  let n = 0
  const waiting = new Map()
  sock.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && waiting.has(d.id)) {
      waiting.get(d.id)(d)
      waiting.delete(d.id)
    }
  }
  return {
    send: (method, params = {}) =>
      new Promise((r) => {
        const id = ++n
        waiting.set(id, r)
        sock.send(JSON.stringify({ id, method, params }))
      }),
    close: () => sock.close(),
  }
}

/** Evaluate in the Electron main process. */
async function mainEval(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${MAIN_INSPECT_PORT}/json/list`)).json()
  const s = await session(targets[0].webSocketDebuggerUrl)
  try {
    const res = await s.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails).slice(0, 300))
    return res.result?.result?.value
  } finally {
    s.close()
  }
}
const windowTitles = () =>
  mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().map((w) => w.getTitle())`)

/* --------------------------------- UI helpers --------------------------------- */

/** With UI_SHOTS=<dir>, a PNG of the window at this point, for a person to look at. */
async function shot(name) {
  if (!process.env.UI_SHOTS) return
  const id = ++seq
  const res = await new Promise((r) => {
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: 'Page.captureScreenshot', params: { format: 'png' } }))
  })
  mkdirSync(process.env.UI_SHOTS, { recursive: true })
  writeFileSync(join(process.env.UI_SHOTS, `${name}.png`), Buffer.from(res.result.data, 'base64'))
}

/** Real keys, through the input pipeline as a keyboard would send them. */
const CTRL = 2
const ALT = 1
async function cdp(method, params) {
  const id = ++seq
  return new Promise((r) => {
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function pressKey(key, code, keyCode, modifiers = 0) {
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers })
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers })
}
const insertText = (text) => cdp('Input.insertText', { text })

const EDITOR = `document.querySelector('.clip-pane__editor .ProseMirror')`
/** How many colors are painted (CSS highlight ranges) in the pane's first code block. */
const PAINTED_IN_PRE = `(() => { const pre = document.querySelector('.clip-pane__editor pre'); return pre ? [...CSS.highlights.values()].reduce((n, h) => n + [...h].filter((r) => pre.contains(r.startContainer)).length, 0) : 0 })()`
/**
 * The share of a text range's ink drawn in `rgb` on screen, from a capture of
 * the window (the colors are painted, not styled, so only pixels tell).
 * `range` is an expression for a range (or its four parts) in the page.
 */
async function inkOf(range, [r, g, b]) {
  const rect = await js(`(() => { const s = ${range}; if (!s) return null; const r = document.createRange(); r.setStart(s.startContainer, s.startOffset); r.setEnd(s.endContainer, s.endOffset); const b = r.getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
  if (!rect || rect.width < 1) return { match: 0, ink: 0, rect }
  // Highlights added in this task are drawn on a later frame: let two go by first.
  await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`)
  await sleep(100)
  return mainEval(`(async () => {
    const { BrowserWindow } = process.mainModule.require('electron')
    const w = BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('Document Converter'))
    const img = await w.webContents.capturePage(${JSON.stringify(rect)})
    const px = img.toBitmap()
    let ink = 0
    let match = 0
    for (let i = 0; i < px.length; i += 4) {
      // BGRA; a pixel well away from the light code background is ink.
      const [b, g, r] = [px[i], px[i + 1], px[i + 2]]
      if (r + g + b > 600) continue
      ink++
      if (Math.abs(r - ${r}) < 45 && Math.abs(g - ${g}) < 45 && Math.abs(b - ${b}) < 45) match++
    }
    return { ink, match: ink ? Math.round((match / ink) * 100) / 100 : 0 }
  })()`)
}
const click = async (label) => {
  const ok = await js(
    `(() => { const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}); if(!b) return false; b.click(); return true })()`,
  )
  if (!ok) throw new Error(`no "${label}" button`)
}
/** A toolbar control drawn as an icon, found by its accessible name. */
const press = async (label) => {
  const ok = await js(`(() => { const b=document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)}); if(!b) return false; b.click(); return true })()`)
  if (!ok) throw new Error(`no "${label}" control`)
}
const editorText = () => js(`${EDITOR}?.textContent ?? null`)
const typeIntoEditor = (html) =>
  js(`(() => { const ed=${EDITOR}.editor; ed.commands.insertContentAt(ed.state.doc.content.size, ${JSON.stringify(html)}) })()`)
const noticeText = () => js(`[...document.querySelectorAll('.app__notice')].map(e=>e.textContent).join(' | ')`)
const windowRegainsFocus = () => js(`window.dispatchEvent(new Event('focus'))`)
const resultIsUp = `!!document.querySelector('.result')`

/** Convert to the clipboard and return what landed there, or the error shown. */
async function convert() {
  await click('Convert to clipboard')
  await waitFor(resultIsUp, 'a result')
  const error = await js(`document.querySelector('.result--err')?.textContent ?? null`)
  if (error !== null) return { error }
  const clip = await js('window.api.readClipboard()')
  return { text: clip.text ?? clip.html ?? '' }
}
const dismiss = async () => {
  await js(`(() => { const b=[...document.querySelectorAll('.result button')].find(b=>['Done','Back'].includes(b.textContent.trim())); b.click() })()`)
  await waitFor(`!document.querySelector('.result')`, 'the result to close')
}
const startOver = async () => {
  await click('Change')
  await waitFor(`!!document.querySelector('.dropzone')`, 'the empty drop zone')
}

/** Write a file with an mtime of its own, so a rewrite is never invisible. */
let tick = 0
function writeAt(path, content) {
  writeFileSync(path, content)
  const when = new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick * 5))
  utimesSync(path, when, when)
}
/** Select an output format whether OutputPicker is expanded (chips) or compact (dropdown). */
const selectTarget = (label) =>
  js(`(() => {
    const sel = document.querySelector('select[aria-label="Convert to format"]');
    if (sel) {
      const opt = [...sel.options].find((o) => o.textContent.trim() === ${JSON.stringify(label)});
      if (!opt) throw new Error('Target option not found: ' + ${JSON.stringify(label)});
      sel.value = opt.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)});
    if (!btn) throw new Error('Target button not found: ' + ${JSON.stringify(label)});
    btn.click();
  })()`)
async function dropFile(path, name) {
  await js(
    `(() => { const dt=new DataTransfer(); dt.setData('text/uri-list', ${JSON.stringify(pathToFileURL(path).href)}); document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})) })()`,
  )
  await waitFor(`[...document.querySelectorAll('.card__name')].some(e=>e.textContent.includes(${JSON.stringify(name)}))`, `${name} to load`)
  await click('Markdown')
}
const paste = (selector, text, html) =>
  js(
    `(() => { const dt=new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); ${html ? `dt.setData('text/html', ${JSON.stringify(html)});` : ''} document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})) })()`,
  )

/** The checkbox labeled `text`, as { checked } or null when it is not shown. */
const checkbox = (text) =>
  js(`(() => { const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(text)}); const i=l?.querySelector('input[type=checkbox]'); return i ? { checked: i.checked } : null })()`)
const toggle = async (text) => {
  const before = (await checkbox(text))?.checked
  await js(`[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(text)}).querySelector('input').click()`)
  await waitFor(`[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(text)})?.querySelector('input').checked === ${!before}`, `"${text}" to change`)
}

/** The select labeled `text`, as { value, text } or null when it is not shown. */
const choice = (text) =>
  js(`(() => { const l=[...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent.trim()===${JSON.stringify(text)}); const s=l?.querySelector('select'); return s ? { value: s.value, text: s.selectedOptions[0]?.textContent } : null })()`)
const choose = async (text, value) => {
  await js(`(() => { const s=[...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent.trim()===${JSON.stringify(text)}).querySelector('select'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change',{bubbles:true})) })()`)
  await waitFor(`[...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent.trim()===${JSON.stringify(text)})?.querySelector('select').value === ${JSON.stringify(value)}`, `"${text}" to change`)
}

function check(name, ok, detail) {
  if (ok) console.log(`ok    ${name}`)
  else {
    failures++
    console.log(`FAIL  ${name}\n      ${String(detail).replace(/\n/g, '\\n').slice(0, 300)}`)
  }
}

/* ----------------------------------- checks ----------------------------------- */

try {
  await waitFor(`!!document.querySelector('.dropzone')`, 'the app to load')

  // The settings file is in this run's own profile (--user-data-dir), never
  // the real userData: a first run writes it there at start.
  const settingsFile = join(profile, 'settings.json')
  check('the settings file is written to the temp profile', existsSync(settingsFile), settingsFile)

  // The window title carries the version; the page's own <title> must not replace it.
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
  let titles = await windowTitles()
  check('the window title shows the version', titles.includes(`Document Converter ${version}`), JSON.stringify(titles))

  // Settings (settings spec 7): Ctrl+, is the menu item's accelerator. A key
  // sent over the DevTools protocol goes straight to the page and never
  // reaches the native menu, so the check is that the item carries Ctrl+, and
  // that invoking it - what the accelerator does - opens the dialog. Escape is
  // the page's own, so it is pressed for real.
  const dialogOpen = `!!document.querySelector('dialog.settings[open]')`
  const pressEscape = async () => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await new Promise((r) => {
        const id = ++seq
        pending.set(id, r)
        ws.send(JSON.stringify({ id, method: 'Input.dispatchKeyEvent', params: { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } }))
      })
    }
  }
  const settingsItem = await mainEval(
    `(() => { const i = process.mainModule.require('electron').Menu.getApplicationMenu().getMenuItemById('settings'); return i && { label: i.label, accelerator: i.accelerator } })()`,
  )
  check('the menu has Settings… at Ctrl+,', settingsItem?.label === 'Settings…' && settingsItem.accelerator === 'CmdOrCtrl+,', JSON.stringify(settingsItem))
  await js(`document.activeElement?.blur()`)
  await mainEval(`process.mainModule.require('electron').Menu.getApplicationMenu().getMenuItemById('settings').click()`)
  await waitFor(dialogOpen, 'the Settings dialog to open from the menu')
  check(
    'Ctrl+, opens the Settings dialog, on its first section',
    await js(`document.activeElement?.getAttribute('role') === 'tab' && document.activeElement.textContent === 'Pictures'`),
    await js(`document.activeElement?.outerHTML.slice(0, 120)`),
  )
  await pressEscape()
  await waitFor(`!document.querySelector('dialog.settings')`, 'Escape to close the Settings dialog')
  check('Escape closes it', true)
  // And the accelerator itself, pressed for real: on X11, XTest sends Ctrl+,
  // through the X server to the app's window (made active for it, then the
  // focus goes back where it was). Elsewhere it is skipped, not failed.
  const x11 = await mainEval(
    `(() => { const w = process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible() && w.getTitle().startsWith('Document Converter')); return { platform: process.platform, display: process.env.DISPLAY ?? '', wayland: process.env.XDG_SESSION_TYPE === 'wayland' && !!process.env.WAYLAND_DISPLAY, xid: w ? w.getNativeWindowHandle().readUInt32LE(0) : 0 } })()`,
  )
  const keySkip =
    x11.platform !== 'linux' ? 'not Linux'
    : !x11.display ? 'no X display'
    : x11.wayland && !headless ? 'a Wayland session'
    : !x11.xid ? 'no app window'
    : spawnSync('which', ['python3']).status !== 0 ? 'python3 is not installed'
    : null
  if (keySkip) console.log(`skip  a real Ctrl+, opens the Settings dialog (skipped: ${keySkip})`)
  else {
    const sent = spawnSync('python3', ['-I', join(ROOT, 'tests', 'e2e', 'xtest-key.py'), String(x11.xid), 'Control_L', 'comma'], {
      env: { ...process.env, DISPLAY: x11.display },
      encoding: 'utf8',
      timeout: 15_000,
    })
    if (sent.status === 77) console.log(`skip  a real Ctrl+, opens the Settings dialog (${sent.stdout.trim()})`)
    else {
      let opened = sent.status === 0
      for (let i = 0; opened && i < 50 && !(await js(dialogOpen)); i++) await sleep(100)
      opened = opened && (await js(dialogOpen))
      check('a real Ctrl+, opens the Settings dialog', opened, `${sent.status} ${sent.stdout}${sent.stderr}`)
      if (opened) {
        await pressEscape()
        await waitFor(`!document.querySelector('dialog.settings')`, 'Escape to close the Settings dialog')
      }
    }
  }
  // From the start screen's link: Escape gives the focus back to the link.
  // A script's click() does not move the focus as a real one does.
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Settings').focus()`)
  await click('Settings')
  await waitFor(dialogOpen, 'the Settings dialog to open from the link')
  await pressEscape()
  await waitFor(`!document.querySelector('dialog.settings')`, 'Escape to close the Settings dialog')
  check('closing gives the focus back to what opened it', await js(`document.activeElement?.textContent === 'Settings'`), await js(`document.activeElement?.outerHTML.slice(0, 120)`))

  // Native dialogs (owner's bug, 2026-10-17): each is modal on the window
  // that asked, and only one is open at a time. The real dialog cannot be
  // driven, so showOpenDialog is stood in for in the main process: it
  // records what it was given and stays open until the test closes it.
  await mainEval(`(() => {
    const { dialog, BrowserWindow } = process.mainModule.require('electron')
    const real = dialog.showOpenDialog
    globalThis.__dialogStub = { real, calls: [], close: null }
    dialog.showOpenDialog = (...args) => {
      const owner = args[0] instanceof BrowserWindow ? args[0] : null
      globalThis.__dialogStub.calls.push({ owned: !!owner, title: owner?.getTitle() ?? '' })
      return new Promise((resolve) => (globalThis.__dialogStub.close = () => resolve({ canceled: true, filePaths: [] })))
    }
  })()`)
  await click('Open files…')
  for (let i = 0; i < 50 && !(await mainEval('globalThis.__dialogStub.calls.length')); i++) await sleep(100)
  await click('Open files…')
  await sleep(800)
  const dialogCalls = await mainEval('globalThis.__dialogStub.calls')
  check('Open shows its dialog on the app\'s window', dialogCalls.length >= 1 && dialogCalls[0].owned && dialogCalls[0].title.startsWith('Document Converter'), JSON.stringify(dialogCalls))
  check('a second Open while the dialog is showing opens no second dialog', dialogCalls.length === 1, JSON.stringify(dialogCalls))
  await mainEval('globalThis.__dialogStub.close?.()')
  await sleep(300)
  await click('Open files…')
  for (let i = 0; i < 50 && (await mainEval('globalThis.__dialogStub.calls.length')) < 2; i++) await sleep(100)
  check('once it has closed, Open shows a dialog again', (await mainEval('globalThis.__dialogStub.calls.length')) === 2, JSON.stringify(await mainEval('globalThis.__dialogStub.calls')))
  await mainEval(`(() => { globalThis.__dialogStub.close?.(); process.mainModule.require('electron').dialog.showOpenDialog = globalThis.__dialogStub.real; delete globalThis.__dialogStub })()`)
  await sleep(300)

  // About opens from the start screen, in its own window, with Chromium's 20 MB of notices collapsed.
  const opened = Date.now()
  await click('About and licenses')
  let about
  for (let i = 0; i < 100 && !about; i++) {
    await sleep(100)
    about = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page' && t.title.startsWith('About '))
  }
  check('About opens in its own window', about?.title === `About Document Converter ${version}`, JSON.stringify(about?.title))
  if (about) {
    console.log(`note  About window appeared after ${Date.now() - opened} ms`)
    // JavaScript is off in that window, so ask the DOM domain, not Runtime.
    const s = await session(about.webSocketDebuggerUrl)
    // The target is listed as soon as <title> is parsed, before the rest of
    // the page. Ask only once the window has finished loading: when the 20 MB
    // page's parsing ends, DevTools replaces its document and every node id
    // handed out before is void, so a query that straddles that moment (the
    // Chromium section is already there, the 20 MB in it is not) finds
    // nothing. Waiting for the Chromium section was not enough: it is parsed
    // before its contents, and under load the swap came mid-query.
    const aboutLoading = () =>
      mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('About '))?.webContents.isLoading() ?? true`)
    for (let i = 0; i < 100 && (await aboutLoading()); i++) await sleep(100)
    console.log(`note  About page fully loaded after ${Date.now() - opened} ms`)
    const doc = (await s.send('DOM.getDocument', { depth: 0 })).result
    const q = async (selector) => (await s.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector })).result?.nodeId ?? 0
    const chromium = await q('details.chromium')
    const openChromium = await q('details.chromium[open]')
    const components = await q('details:not(.chromium)')
    const navId = await q('nav')
    const nav = navId ? (await s.send('DOM.getOuterHTML', { nodeId: navId })).result?.outerHTML : ''
    s.close()
    check('About lists the third-party components', components > 0 && !/Third-party software \(0\)/.test(nav), nav)
    check('the Chromium notices are there and start collapsed', chromium > 0 && openChromium === 0, { chromium, openChromium })
    titles = await windowTitles()
    check('the About window title shows the version too', titles.includes(`About Document Converter ${version}`), JSON.stringify(titles))
    await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('About '))?.close()`)
  }

  // A file is read from disk at every conversion, not once when it is added.
  const live = join(work, 'live.md')
  writeAt(live, '# Version ONE\n')
  await dropFile(live, 'live.md')
  let out = await convert()
  check('a dropped file converts', out.text?.includes('Version ONE'), JSON.stringify(out))
  await dismiss()
  writeAt(live, '# Version TWO\n')
  out = await convert()
  check('a file changed on disk converts as it is now', out.text?.includes('Version TWO'), JSON.stringify(out))
  await dismiss()

  // A file that is gone is an error, never the bytes it used to have.
  unlinkSync(live)
  out = await convert()
  check('a deleted file is reported, by name', /live\.md/.test(out.error ?? '') && /moved, renamed or deleted/.test(out.error ?? ''), JSON.stringify(out))
  await dismiss()
  await startOver()

  // A database with a view: the view's rows are left out until asked for.
  const db = join(work, 'pantry.sqlite')
  const made = spawnSync('python3', ['-I', '-c', [
    'import sqlite3, sys',
    'c = sqlite3.connect(sys.argv[1])',
    "c.execute('CREATE TABLE jars (shelf TEXT, flavor TEXT, jars INTEGER)')",
    "c.executemany('INSERT INTO jars VALUES (?, ?, ?)', [('top', 'quincemarmalade', 3), ('top', 'gooseberryjam', 2), ('low', 'damsonjelly', 5)])",
    "c.execute('CREATE TABLE shelves (shelf TEXT, room TEXT)')",
    "c.execute(\"INSERT INTO shelves VALUES ('top', 'larder')\")",
    "c.execute('CREATE VIEW shelftotals AS SELECT shelf, SUM(jars) AS jarsumzz FROM jars GROUP BY shelf')",
    'c.commit()',
  ].join('\n'), db])
  if (made.status !== 0) throw new Error(`could not make the test database: ${made.stderr}`)
  await dropFile(db, 'pantry.sqlite')
  let box = await checkbox('Include view results')
  check('a database with a view offers "Include view results"', box !== null, JSON.stringify(box))
  check('"Include view results" starts unchecked', box?.checked === false, JSON.stringify(box))
  out = await convert()
  check('without it, the view is left out', out.text?.includes('quincemarmalade') && !/^#+ shelftotals/m.test(out.text ?? ''), JSON.stringify(out))
  await dismiss()
  await toggle('Include view results')
  out = await convert()
  check('with it, the view is converted too', out.text?.includes('quincemarmalade') && /^#+ shelftotals/m.test(out.text ?? '') && /\| *jarsumzz *\|/.test(out.text), JSON.stringify(out))
  await dismiss()
  await startOver()

  // A transcript keeps its cue times unless told not to.
  const vtt = join(work, 'chat.vtt')
  writeAt(vtt, 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Zorbo Quill>Shall we begin the pickling?\n\n00:00:04.000 --> 00:00:06.500\n<v Mira Vantablue>Only once the jars are warm.\n\n00:00:07.000 --> 00:00:09.000\n<v Zorbo Quill>Warm they are.\n')
  await dropFile(vtt, 'chat.vtt')
  box = await checkbox('Include timestamps')
  check('a transcript offers "Include timestamps"', box !== null, JSON.stringify(box))
  check('"Include timestamps" starts checked', box?.checked === true, JSON.stringify(box))
  out = await convert()
  check('with it, the transcript shows the cue times', /00:00:0[14]/.test(out.text ?? '') && out.text.includes('pickling'), JSON.stringify(out))
  await dismiss()
  await toggle('Include timestamps')
  out = await convert()
  check('without it, the cue times are gone', !/\d\d:\d\d:\d\d/.test(out.text ?? '') && out.text?.includes('pickling'), JSON.stringify(out))
  await dismiss()
  await startOver()

  // Neither checkbox is offered for a file they mean nothing to.
  const plain = join(work, 'plain.md')
  writeAt(plain, '# Nothing to tick\n')
  await dropFile(plain, 'plain.md')
  const boxes = [await checkbox('Include view results'), await checkbox('Include timestamps')]
  check('neither checkbox is offered for a Markdown file', boxes.every((b) => b === null), JSON.stringify(boxes))
  await startOver()

  // The Diagrams choice (spec B4, V1): shown for an output that takes SVG when
  // an input has a diagram, known as soon as the file is added (never opened
  // in the editor); hidden for Word; its value kept while hidden.
  await dropFile(join(ROOT, 'tests', 'corpus', 'diagram-notes.md'), 'diagram-notes.md')
  await click('PDF')
  let diagramsChoice = await choice('Diagrams and formulas')
  check('a file with diagrams, never opened, offers "Diagrams and formulas" for PDF', diagramsChoice !== null, JSON.stringify(diagramsChoice))
  check('"Diagrams and formulas" starts as Sharp (SVG)', diagramsChoice?.value === 'svg' && diagramsChoice?.text === 'Sharp (SVG)', JSON.stringify(diagramsChoice))
  await choose('Diagrams and formulas', 'png')
  await click('Word')
  check('it is not offered for Word', (await choice('Diagrams and formulas')) === null, 'shown for Word')
  await click('PDF')
  diagramsChoice = await choice('Diagrams and formulas')
  check('it keeps its value while hidden', diagramsChoice?.value === 'png', JSON.stringify(diagramsChoice))
  await startOver()
  await dropFile(plain, 'plain.md')
  await click('PDF')
  check('it is not offered for a file with no diagrams', (await choice('Diagrams and formulas')) === null, 'shown')
  await startOver()
  // Graphviz alone is something drawn (step 17), so the choice applies to it.
  await dropFile(join(ROOT, 'tests', 'corpus', 'graphviz-notes.md'), 'graphviz-notes.md')
  await click('PDF')
  check('a Graphviz-only file offers "Diagrams and formulas" for PDF', (await choice('Diagrams and formulas')) !== null, 'not shown')
  await startOver()
  // A file past the 2 MB the hint reads whole is scanned instead, so it offers the choice too.
  const large = join(work, 'large-notes.md')
  writeAt(large, 'The reading room opens at nine, and the quiet tables are upstairs.\n\n'.repeat(40_000) + '```mermaid\ngraph LR\n  A --> B\n```\n')
  await dropFile(large, 'large-notes.md')
  await click('PDF')
  check('a 2.6 MB file with a diagram near its end, never opened, offers "Diagrams and formulas"', (await choice('Diagrams and formulas')) !== null, 'not shown')
  await startOver()

  // Diagrams drawn in the editor (spec B11): edit one, see the live preview,
  // close it, and convert to the clipboard as HTML, where it is drawn too.
  await dropFile(join(ROOT, 'tests', 'corpus', 'diagram-notes.md'), 'diagram-notes.md')
  await click('Edit')
  await waitFor(`document.querySelectorAll('.rb[data-state=picture]').length >= 1`, 'the first diagram to be drawn')
  const blockStates = () => js(`[...document.querySelectorAll('.rb')].map((b) => b.dataset.state)`)
  await waitFor(`document.querySelectorAll('.rb')[3]?.dataset.state === 'picture'`, 'the Graphviz diagram to be drawn')
  let states = await blockStates()
  check('the editor draws the Mermaid and Graphviz diagrams, and shows the broken one with its message', states[0] === 'picture' && states[2] === 'error' && states[3] === 'picture', JSON.stringify(states))
  const dotPicture = await js(`(() => {
    const img = document.querySelectorAll('.rb')[3].querySelector('.rb__picture img')
    const src = img?.getAttribute('src') ?? ''
    const svg = src.startsWith('data:image/svg+xml;base64,') ? decodeURIComponent(escape(atob(src.split(',')[1]))) : ''
    return { svg: Boolean(svg), font: /font-family="Arial, &quot;Liberation Sans&quot;, Helvetica, sans-serif"/.test(svg), width: img?.naturalWidth ?? 0, shown: img?.getBoundingClientRect().width ?? 0 }
  })()`)
  check('the Graphviz drawing is an SVG <img> in the pane, labels in the font stack', dotPicture.svg && dotPicture.font && dotPicture.width > 0 && dotPicture.shown > 0, JSON.stringify(dotPicture))
  const firstSrc = () => js(`document.querySelector('.rb .rb__picture img')?.getAttribute('src') ?? null`)
  const before = await firstSrc()
  check('a drawing is an <img> of SVG, never markup in the page', before?.startsWith('data:image/svg+xml;base64,') && (await js(`!document.querySelector('.clip-pane__editor svg')`)), String(before).slice(0, 60))
  await js(`document.querySelector('.rb .rb__picture').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }))`)
  await waitFor(`document.querySelector('.rb').dataset.state === 'editing'`, 'the diagram to open for editing')
  await js(`${EDITOR}.editor.commands.insertContent('\\n  H --> Z[Archived]')`)
  await waitFor(`(document.querySelector('.rb .rb__preview img')?.getAttribute('src') ?? ${JSON.stringify(before)}) !== ${JSON.stringify(before)}`, 'the live preview to redraw')
  await js(`${EDITOR}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`)
  await waitFor(`document.querySelector('.rb').dataset.state === 'picture'`, 'the diagram to close')
  check('closing the editor leaves the new drawing in place', (await firstSrc()) !== before, 'unchanged picture')
  await selectTarget('HTML')
  await click('Convert to clipboard')
  await waitFor(resultIsUp, 'a result')
  const clip = await mainEval(`(() => { const { clipboard } = process.mainModule.require('electron'); return { html: clipboard.readHTML(), text: clipboard.readText() } })()`)
  // Two Mermaid diagrams and the Graphviz one, and the formula (step 18); the broken diagram stays source.
  const clipPictures = (clip.html.match(/<img[^>]+src="data:image\/png;base64,/g) ?? []).length
  check('converted to the clipboard, the edited diagram is drawn in the HTML', clipPictures === 4 && !clip.html.includes('Archived'), `${clipPictures} pictures: ${clip.html.slice(0, 300)}`)
  check('and is its edited source in the plain text', clip.text.includes('H --> Z[Archived]'), clip.text.slice(0, 300))
  await dismiss()
  await waitFor(`!!${EDITOR}`, 'the edit pane to come back')

  // Insert Diagram (spec B13): drawn at once from its starter; one undo removes it.
  const pane = () => js(`${EDITOR}.editor.getHTML()`)
  const withoutInsert = await pane()
  await press('Diagram')
  await click('Mermaid diagram')
  await waitFor(`!!document.querySelector('.rb[data-state=editing] .rb__preview img')`, 'the inserted diagram to preview')
  check('Insert diagram adds a Mermaid block with a starter', (await pane()).includes('<pre><code class="language-mermaid">flowchart LR\n  A --&gt; B</code></pre>'), await pane())
  await press('Undo')
  check('one undo removes the inserted diagram', (await pane()) === withoutInsert, await pane())
  await startOver()

  // A 500-formula document opens at once (spec B11); diagrams are drawn as they scroll into view.
  const formulas = join(work, 'formulas.md')
  writeAt(formulas, ['# Exercises', ...Array.from({ length: 500 }, (_, i) => `Step ${i}: the value $x_{${i}}^2 + ${i}$ holds.` + (i % 25 === 0 ? `\n\n$$\n\\sum_{k=0}^{${i}} k\n$$` : ''))].join('\n\n'))
  await dropFile(formulas, 'formulas.md')
  const painted = await js(`new Promise((done) => {
    const t0 = performance.now()
    ;[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Edit').click()
    const tick = () => document.querySelector('.clip-pane__editor .ProseMirror') ? requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - t0))) : requestAnimationFrame(tick)
    tick()
  })`)
  console.log(`note  500-formula document: Edit to first paint ${Math.round(painted)} ms`)
  check('a 500-formula document opens in the editor at once', painted < 3000 && (await js(`document.querySelectorAll('.clip-pane__editor .rm').length`)) === 500, `${painted} ms`)
  // TeX is drawn (MathJax, step 18): the inline formulas and the display one on screen.
  await waitFor(`document.querySelector('.clip-pane__editor .rm')?.dataset.state === 'picture' && document.querySelector('.clip-pane__editor .rb--math')?.dataset.state === 'picture'`, 'the first formulas to be drawn')
  const mathShown = await js(`(() => {
    const rm = document.querySelector('.clip-pane__editor .rm img')
    const rb = document.querySelector('.clip-pane__editor .rb--math .rb__picture img')
    const svgOf = (img) => (img?.getAttribute('src') ?? '').startsWith('data:image/svg+xml;base64,')
    // The formula's bottom sits below the text's baseline by its depth: compare with the text around it.
    const p = rm?.closest('p')
    const range = document.createRange()
    range.setStart(p.firstChild, 0)
    range.setEnd(p.firstChild, 4)
    const text = range.getBoundingClientRect()
    const box = rm.getBoundingClientRect()
    return { inline: svgOf(rm), display: svgOf(rb), align: rm.style.verticalAlign, inlineH: box.height, textH: text.height, belowText: box.bottom - text.bottom, alt: rm.alt, centered: rb ? Math.abs((rb.getBoundingClientRect().left + rb.getBoundingClientRect().right) / 2 - (rb.closest('.rb').getBoundingClientRect().left + rb.closest('.rb').getBoundingClientRect().right) / 2) : -1 }
  })()`)
  console.log(`note  formula in the pane: ${JSON.stringify(mathShown)}`)
  check('the editor draws inline and display TeX as SVG <img>s, the inline one lowered onto the baseline', mathShown.inline && mathShown.display && /^-[0-9.]+ex$/.test(mathShown.align) && mathShown.alt === 'x_{0}^2 + 0' && mathShown.inlineH > mathShown.textH * 0.6 && mathShown.inlineH < mathShown.textH * 2, JSON.stringify(mathShown))
  // The inline-formula popover stays inside the pane and the window, beside
  // its formula and never over it, at every edge (lib/place-popover.ts).
  await js(`(() => {
    const ed = ${EDITOR}.editor
    const words = Array.from({ length: 90 }, (_, i) => 'step ' + i + ' <code class="language-math">y_{' + i + '}</code>').join(' ')
    ed.commands.insertContentAt(0, '<p>' + words + '</p>')
    document.querySelector('.clip-pane__editor').scrollTop = 0
  })()`)
  await sleep(300)
  /** Open the popover of the formula `pick` chooses among those on screen, and measure it. */
  const popoverAt = (pick) => js(`(async () => {
    const ed = ${EDITOR}.editor
    const pane = document.querySelector('.clip-pane__editor')
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const p = pane.getBoundingClientRect()
    const bounds = { left: Math.max(0, p.left), top: Math.max(0, p.top), right: Math.min(innerWidth, p.right), bottom: Math.min(innerHeight, p.bottom) }
    const shown = [...pane.querySelectorAll('.rm:not(.rm--display)')].filter((rm) => { const b = rm.getBoundingClientRect(); return b.top >= bounds.top && b.bottom <= bounds.bottom && b.width > 0 })
    const rm = (${pick})(shown, bounds)
    if (!rm) return null
    let pos = ed.view.posAtDOM(rm, 0)
    if (ed.state.doc.nodeAt(pos)?.type.name !== 'mathInline') pos -= 1
    ed.commands.setNodeSelection(pos)
    ed.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    for (let i = 0; i < 30 && !(document.querySelector('.rm-pop') && document.querySelector('.rm-pop').style.visibility !== 'hidden'); i++) await frame()
    await frame()
    const pop = document.querySelector('.rm-pop')
    if (!pop) return { open: false }
    const measure = () => {
      const a = pop.getBoundingClientRect()
      const f = rm.querySelector('.rm__face')?.getBoundingClientRect() ?? rm.getBoundingClientRect()
      return { inside: a.left >= bounds.left - 1 && a.right <= bounds.right + 1 && a.top >= bounds.top - 1 && a.bottom <= bounds.bottom + 1, clear: a.top >= f.bottom - 1 || a.bottom <= f.top + 1, side: pop.classList.contains('rm-pop--above') ? 'above' : 'below', pop: [a.left, a.top, a.right, a.bottom].map(Math.round), face: [f.left, f.top, f.right, f.bottom].map(Math.round) }
    }
    const first = measure()
    // Scrolled a little while open, it follows its formula.
    pane.scrollTop += 12
    await frame()
    const scrolled = measure()
    pane.scrollTop -= 12
    await frame()
    pop.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await frame()
    return { open: true, ...first, followed: scrolled.inside && Math.abs(scrolled.pop[1] - scrolled.face[3] - (first.pop[1] - first.face[3])) <= 2 || scrolled.side !== first.side, bounds: [bounds.left, bounds.top, bounds.right, bounds.bottom].map(Math.round) }
  })()`)
  const rightmost = '(shown) => shown.reduce((a, b) => (b.getBoundingClientRect().right > a.getBoundingClientRect().right ? b : a))'
  const leftmost = '(shown) => shown.reduce((a, b) => (b.getBoundingClientRect().left < a.getBoundingClientRect().left ? b : a))'
  const lowest = '(shown) => shown.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a))'
  const atEdges = { right: await popoverAt(rightmost), left: await popoverAt(leftmost), bottom: await popoverAt(lowest) }
  console.log(`note  formula popover at the pane edges: ${JSON.stringify(atEdges)}`)
  check(
    'the formula popover stays inside the pane at its right, left and bottom edges, beside its formula (above it at the bottom), and follows it when the pane scrolls',
    Object.values(atEdges).every((e) => e?.open && e.inside && e.clear && e.followed) && atEdges.bottom.side === 'above' && atEdges.right.side === 'below',
    JSON.stringify(atEdges),
  )
  // The narrowest window (560 px, its minimum): the popover is no wider than the pane, and still inside it.
  const wide = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).getSize()`)
  await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setSize(560, ${wide[1]})`)
  await sleep(400)
  const narrowPop = { right: await popoverAt(rightmost), bottom: await popoverAt(lowest) }
  await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setSize(${wide[0]}, ${wide[1]})`)
  await sleep(400)
  console.log(`note  formula popover in a 560 px window: ${JSON.stringify(narrowPop)}`)
  check('in a narrow window the formula popover still fits inside the pane, beside its formula', Object.values(narrowPop).every((e) => e?.open && e.inside && e.clear), JSON.stringify(narrowPop))
  await startOver()
  const many = join(work, 'many.md')
  writeAt(many, Array.from({ length: 40 }, (_, i) => `Diagram ${i}.\n\n\`\`\`mermaid\nflowchart LR\n  A${i}[Start ${i}] --> B${i}[End ${i}]\n\`\`\``).join('\n\n'))
  await dropFile(many, 'many.md')
  await click('Edit')
  await waitFor(`document.querySelectorAll('.rb[data-state=picture]').length >= 2`, 'the diagrams on screen to be drawn')
  await sleep(1500)
  states = await blockStates()
  check('only the diagrams on screen and next to it are drawn', states[0] === 'picture' && states.at(-1) === 'waiting' && states.filter((s) => s === 'picture').length < 15, states.join(' '))
  await js(`document.querySelector('.clip-pane__editor').scrollTop = 1e6`)
  await waitFor(`[...document.querySelectorAll('.rb')].at(-1).dataset.state === 'picture'`, 'the last diagram to be drawn on scroll')
  check('scrolling to the end draws the last diagram', true)
  await startOver()

  // Pasted Python (the owner's report): one code block in the pane, tagged
  // with its guessed language, and highlighted once converted.
  await paste('.dropzone', '# Totals for an invented ledger\nimport math\n\ndef total(items):\n    result = 0\n    for item in items:\n        result += item.amount\n    return math.floor(result)\n')
  await waitFor(`!!${EDITOR}`, 'the edit pane')
  const pastedCode = await js(`${EDITOR}.editor.getHTML()`)
  check('pasted Python opens as one Python code block, not a heading', /^<pre><code class="language-python"># Totals/.test(pastedCode) && !pastedCode.includes('<h1'), pastedCode.slice(0, 200))
  // Colored in the pane too, in the outputs' palette (lib/code-color.ts).
  // The colors are painted as CSS highlights (ranges beside the DOM), so they
  // are read from the page's highlight registry, and checked on screen by pixels.
  await waitFor(`${PAINTED_IN_PRE} > 0`, 'the pasted Python to be colored')
  const tokenColors = () => js(`(() => {
    const pre = document.querySelector('.clip-pane__editor pre')
    const words = (name) => [...(CSS.highlights.get(name) ?? [])].filter((r) => pre.contains(r.startContainer)).map((r) => r.startContainer.data.slice(r.startOffset, r.endOffset))
    return { keywords: words('hljs-keyword'), spans: ${PAINTED_IN_PRE} }
  })()`)
  const colors = await tokenColors()
  const keywordInk = await inkOf(`[...CSS.highlights.get('hljs-keyword')].find((r) => r.startContainer.data.slice(r.startOffset, r.endOffset) === 'def')`, [207, 34, 46])
  const plainInk = await inkOf(`(() => { const w = document.createTreeWalker(document.querySelector('.clip-pane__editor pre code'), NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) { const i = t.data.indexOf('result'); if (i >= 0) return { startContainer: t, startOffset: i, endContainer: t, endOffset: i + 6 } } return null })()`, [207, 34, 46])
  check(
    'the pane colors the pasted Python: "def" is painted keyword red on screen, plain text is not',
    colors.keywords.includes('def') && keywordInk.match > 0.15 && plainInk.match === 0,
    JSON.stringify({ colors, keywordInk, plainInk }),
  )
  // The language picker: Plain text takes the colors off and the class out; back to Python puts both back.
  const pastedHtml = await js(`${EDITOR}.editor.getHTML()`)
  if (process.env.UI_SHOTS) {
    // A JavaScript block beside it, for the picture only; the pane is put back after.
    await typeIntoEditor('<p>And in JavaScript:</p><pre><code class="language-javascript">// Invented totals\nconst rate = 0.2\nfunction total(items) {\n  return items.reduce((sum, item) => sum + item.amount * (1 + rate), 0)\n}\nconsole.log(`total: ${total([])}`)</code></pre>')
  }
  await js(`${EDITOR}.editor.commands.setTextSelection(5)`)
  await waitFor(`!!document.querySelector('.clip-pane__editor pre button.code-lang__button')`, 'the language picker')
  await shot('python-and-js')
  // Ctrl+Alt+L from the code opens the block's picker with its filter focused, as a keyboard user would.
  await js(`${EDITOR}.editor.commands.focus()`)
  await pressKey('l', 'KeyL', 76, CTRL | ALT)
  await waitFor(`document.activeElement?.getAttribute('role') === 'combobox'`, 'the picker filter to take the focus')
  const pickerState = () => js(`(() => {
    const input = document.activeElement?.getAttribute('role') === 'combobox' ? document.activeElement : null
    const pop = document.querySelector('.code-lang-pop')
    const list = input && document.getElementById(input.getAttribute('aria-controls'))
    const active = input && document.getElementById(input.getAttribute('aria-activedescendant'))
    const pane = document.querySelector('.clip-pane__editor').getBoundingClientRect()
    const a = pop?.getBoundingClientRect()
    const b = document.querySelector('.clip-pane__editor pre button.code-lang__button')?.getBoundingClientRect()
    const bounds = { left: Math.max(0, pane.left), top: Math.max(0, pane.top), right: Math.min(innerWidth, pane.right), bottom: Math.min(innerHeight, pane.bottom) }
    return {
      focused: !!input,
      listbox: list?.getAttribute('role') ?? null,
      options: list ? list.querySelectorAll('[role=option]').length : 0,
      active: active?.getAttribute('aria-selected') === 'true' ? active.textContent : null,
      inside: !!a && a.left >= bounds.left - 1 && a.right <= bounds.right + 1 && a.top >= bounds.top - 1 && a.bottom <= bounds.bottom + 1,
      besideButton: !!a && !!b && (a.top >= b.bottom - 1 || a.bottom <= b.top + 1) && Math.abs(a.right - b.right) < 3,
      pop: a ? [a.left, a.top, a.right, a.bottom].map(Math.round) : null,
      button: b ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null,
      pane: [bounds.left, bounds.top, bounds.right, bounds.bottom].map(Math.round),
      window: [innerWidth, innerHeight],
    }
  })()`)
  const pickerOpen = await pickerState()
  await shot('picker-open')
  console.log(`note  language picker: ${JSON.stringify(pickerOpen)}`)
  check(
    'Ctrl+Alt+L in a code block opens its language picker, a combobox listing the languages from its own, beside its button and inside the pane',
    pickerOpen.focused && pickerOpen.listbox === 'listbox' && pickerOpen.options > 40 && pickerOpen.active === 'Python' && pickerOpen.inside && pickerOpen.besideButton,
    JSON.stringify(pickerOpen),
  )
  // Typed into the filter and chosen with Enter, by real keys.
  await insertText('plain')
  const filtered = await pickerState()
  await pressKey('Enter', 'Enter', 13)
  const asPlain = { html: await js(`${EDITOR}.editor.getHTML()`), focus: await js(`document.activeElement === ${EDITOR}`), ...(await tokenColors()) }
  check(
    'typing "plain" and Enter in the picker uncolors the block, drops its class and goes back to the code',
    filtered.options === 1 && filtered.active === 'Plain text' && asPlain.spans === 0 && asPlain.focus && /^<pre><code># Totals/.test(asPlain.html),
    JSON.stringify({ filtered, asPlain }).slice(0, 300),
  )
  await pressKey('l', 'KeyL', 76, CTRL | ALT)
  await waitFor(`document.activeElement?.getAttribute('role') === 'combobox'`, 'the picker filter to take the focus')
  await insertText('py')
  const byAlias = await pickerState()
  await pressKey('Enter', 'Enter', 13)
  const back = { html: await js(`${EDITOR}.editor.getHTML()`), caret: await js(`${EDITOR}.editor.state.selection.from`), ...(await tokenColors()) }
  check(
    'typing the alias "py" finds Python; Enter colors the block again, saves class="language-python" and leaves the caret where it was',
    byAlias.active === 'Python' && back.spans > 0 && back.caret === 5 && /^<pre><code class="language-python"># Totals/.test(back.html),
    JSON.stringify({ byAlias, back }).slice(0, 300),
  )
  // Escape goes back to the code, changing nothing; arrows move through the list.
  await pressKey('l', 'KeyL', 76, CTRL | ALT)
  await waitFor(`document.activeElement?.getAttribute('role') === 'combobox'`, 'the picker filter to take the focus')
  await pressKey('ArrowDown', 'ArrowDown', 40)
  const moved = await pickerState()
  await pressKey('Escape', 'Escape', 27)
  const escaped = { html: await js(`${EDITOR}.editor.getHTML()`), focus: await js(`document.activeElement === ${EDITOR}`), open: await js(`!!document.querySelector('.code-lang-pop')`) }
  check('Down moves on from Python; Escape closes the picker and goes back to the code, changing nothing', moved.active !== 'Python' && moved.active !== null && escaped.focus && !escaped.open && escaped.html === back.html, JSON.stringify({ moved, escaped }).slice(0, 300))
  // The narrowest window (560 px): the list still fits inside the pane, beside its button.
  {
    const wide = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).getSize()`)
    await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setSize(560, ${wide[1]})`)
    await sleep(400)
    await js(`document.querySelector('.clip-pane__editor pre button.code-lang__button').click()`)
    await waitFor(`document.activeElement?.getAttribute('role') === 'combobox'`, 'the picker filter to take the focus')
    await sleep(100)
    const narrowPicker = await pickerState()
    await pressKey('Escape', 'Escape', 27)
    await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setSize(${wide[0]}, ${wide[1]})`)
    await sleep(400)
    console.log(`note  language picker in a 560 px window: ${JSON.stringify(narrowPicker)}`)
    // Across, inside the pane; down, a short pane may let it reach past, inside the window, to show a usable list.
    const [l, t, r, b] = narrowPicker.pop ?? []
    const across = l >= narrowPicker.pane[0] - 1 && r <= narrowPicker.pane[2] + 1
    const tall = b - t >= Math.min(200, narrowPicker.pane[3] - narrowPicker.pane[1]) - 1 && t >= 0 && b <= narrowPicker.window[1]
    check('in the narrowest window the language picker fits across the pane, beside its button, tall enough to use', across && tall && narrowPicker.besideButton, JSON.stringify(narrowPicker))
  }
  // Real typing (through the DOM, not a command) right beside the picker, at the block's start.
  await js(`${EDITOR}.editor.commands.focus(1)`)
  // Tiptap focuses the view on the next animation frame; until then the page's
  // caret is wherever it was last (by the picker), and typed text goes there.
  await waitFor(`${EDITOR}.editor.view.hasFocus() && getSelection().anchorNode?.nodeType === Node.TEXT_NODE && getSelection().anchorOffset === 0`, 'the caret at the start of the code')
  {
    const id = ++seq
    await new Promise((r) => {
      pending.set(id, r)
      ws.send(JSON.stringify({ id, method: 'Input.insertText', params: { text: 'z' } }))
    })
  }
  await sleep(100)
  const typed = await js(`${EDITOR}.editor.getHTML()`)
  check('typing at the start of a colored block puts the text in the code, not in the picker', typed.startsWith('<pre><code class="language-python">z# Totals'), typed.slice(0, 120))
  await js(`${EDITOR}.editor.commands.setContent(${JSON.stringify(pastedHtml)})`)
  // Keystroke to paint in a 5,000-line Python block, colored and plain.
  const typingCost = (language) => js(`(async () => {
    const ed = ${EDITOR}.editor
    const unit = ['def total(items, rate=0.2):', '    """Sum the invented prices."""', '    out = 0', '    for i in items:', '        out += i.price * (1 + rate)  # tax', '    return round(out, 2)', '']
    const code = Array.from({ length: 5000 }, (_, i) => unit[i % unit.length]).join('\\n')
    ed.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: ${JSON.stringify(language)} }, content: [{ type: 'text', text: code }] }] })
    await new Promise((r) => setTimeout(r, 600))
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await frame()
    // work: the keystroke's transaction, DOM update and layout, done at once;
    // paint: until the frame after it is drawn, which includes waiting for that frame.
    const work = []
    const paint = []
    for (let k = 0; k < 25; k++) {
      ed.commands.setTextSelection(1500 + k)
      await frame()
      const t0 = performance.now()
      ed.commands.insertContent('x')
      void document.querySelector('.clip-pane__editor pre').getBoundingClientRect()
      work.push(performance.now() - t0)
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
      paint.push(performance.now() - t0)
    }
    const median = (a) => Math.round(a.sort((x, y) => x - y)[a.length >> 1] * 10) / 10
    return { work: median(work), paint: median(paint), spans: ${PAINTED_IN_PRE} }
  })()`)
  // Coloring is judged against the same block uncolored, measured in
  // turns and keeping each one's best, not against a fixed budget: a busy
  // desktop slows both alike (an absolute 30 ms failed at 54-57 ms that way).
  const best = (a, b) => (b === undefined || a.work < b.work ? a : b)
  let coloredCost
  let plainCost
  for (let round = 0; round < 3; round++) {
    plainCost = best(await typingCost(null), plainCost)
    coloredCost = best(await typingCost('python'), coloredCost)
  }
  console.log(`note  5,000-line Python block, keystroke in ms: colored ${JSON.stringify(coloredCost)}, plain ${JSON.stringify(plainCost)}`)
  check(
    'typing in a 5,000-line Python block costs little more colored than plain',
    coloredCost.spans > 0 && coloredCost.work < plainCost.work * 1.5 + 5,
    JSON.stringify({ colored: coloredCost, plain: plainCost }),
  )
  // Only what is on screen is colored: scrolled to the middle of the block,
  // the lines there are painted, and the top of the block is not.
  const scrolled = await js(`(async () => {
    const ed = ${EDITOR}.editor
    const unit = ['def total(items, rate=0.2):', '    """Sum the invented prices."""', '    out = 0', '    for i in items:', '        out += i.price * (1 + rate)  # tax', '    return round(out, 2)', '']
    const code = Array.from({ length: 5000 }, (_, i) => unit[i % unit.length]).join('\\n')
    ed.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: code }] }] })
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await frame()
    const pane = document.querySelector('.clip-pane__editor')
    const pre = pane.querySelector('pre')
    const lineHeight = parseFloat(getComputedStyle(pre).lineHeight) || 20
    const rects = () => [...CSS.highlights.values()].flatMap((h) => [...h]).filter((r) => pre.contains(r.startContainer)).map((r) => { const x = document.createRange(); x.setStart(r.startContainer, r.startOffset); x.setEnd(r.endContainer, r.endOffset); return x.getBoundingClientRect() })
    const t0 = performance.now()
    pane.scrollTop = pane.scrollHeight * 0.6
    const box = pane.getBoundingClientRect()
    let onScreen = 0
    for (let i = 0; i < 60 && onScreen < 20; i++) {
      await new Promise((r) => requestAnimationFrame(r))
      onScreen = rects().filter((b) => b.bottom > box.top && b.top < box.bottom).length
    }
    const ms = performance.now() - t0
    const all = rects()
    const reach = (${COLOR_MARGIN_LINES} + 60) * lineHeight
    return { onScreen, total: all.length, farAbove: all.filter((b) => b.bottom < box.top - reach).length, farBelow: all.filter((b) => b.top > box.bottom + reach).length, ms: Math.round(ms) }
  })()`)
  console.log(`note  scrolled to the middle of a 5,000-line block: ${JSON.stringify(scrolled)}`)
  check(
    'scrolled to the middle of a 5,000-line block, the lines on screen are colored, and lines far from the screen are not',
    scrolled.onScreen >= 20 && scrolled.farAbove === 0 && scrolled.farBelow === 0 && scrolled.total < 3000,
    JSON.stringify(scrolled),
  )
  // First color: a block in a language whose grammar is not loaded yet waits
  // for it (code-grammars.ts); one already loaded colors on the same frame.
  const firstColor = (language) => js(`(async () => {
    const ed = ${EDITOR}.editor
    const t0 = performance.now()
    ed.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: ${JSON.stringify(language)} }, content: [{ type: 'text', text: 'fn main() {\\n    let n = 42; // invented\\n}' }] }] })
    const painted = () => ${PAINTED_IN_PRE} > 0
    const sync = painted()
    while (!painted() && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 1))
    return { language: ${JSON.stringify(language)}, sync, ms: Math.round((performance.now() - t0) * 10) / 10 }
  })()`)
  const cold = await firstColor('kotlin')
  const warm = await firstColor('kotlin')
  console.log(`note  first color: grammar not loaded ${JSON.stringify(cold)}, loaded ${JSON.stringify(warm)}`)
  check('a block in a language not loaded yet is colored once its grammar is in, and at once after that', !cold.sync && cold.ms < 1000 && warm.sync, JSON.stringify({ cold, warm }))
  await js(`${EDITOR}.editor.commands.setContent(${JSON.stringify(pastedHtml)})`)
  await selectTarget('HTML')
  await click('Convert to clipboard')
  await waitFor(resultIsUp, 'a result')
  const highlighted = await mainEval(`process.mainModule.require('electron').clipboard.readHTML()`)
  check('converted, the pasted Python is highlighted', highlighted.includes('<code class="language-python hljs">') && highlighted.includes('<span class="hljs-keyword">def</span>'), highlighted.slice(0, 300))
  await dismiss()
  await waitFor(`!!${EDITOR}`, 'the edit pane to come back')
  await startOver()

  // The owner's copy: PyCharm's rich-text flavor, one inline-styled <pre>
  // naming no language, beside the plain text.
  const pyText = 'import math\n\ndef greet(name):\n    if name:\n        print(f"Hello, {name}")\n    return math.pi\n'
  // The shape PyCharm put on the X clipboard: a styled <div> round the <pre>, `<br>` line ends, `&#32;` spaces.
  const pyHtml = '<html><head><meta http-equiv="content-type" content="text/html; charset=UTF-8"></head><body><div style="background-color:#191a1c;color:#bcbec4"><pre style="font-family:\'JetBrains Mono\',monospace;font-size:9.8pt;">' +
    pyText.split('\n').slice(0, -1).map((l) => l.replace(/ /g, '&#32;').replace(/^((?:&#32;)*)(import|def|if|return)&#32;/, '$1<span style="color:#cf8e6d;">$2&#32;</span>') + '<br>').join('') +
    '</pre></div></body></html>'
  await paste('.dropzone', pyText, pyHtml)
  await waitFor(`!!${EDITOR}`, 'the edit pane')
  const fromPyCharm = await js(`${EDITOR}.editor.getHTML()`)
  check('a PyCharm rich-text copy opens as a Python code block', /^<pre><code class="language-python">import math\n\ndef greet/.test(fromPyCharm), fromPyCharm.slice(0, 200))
  await selectTarget('HTML')
  await click('Convert to clipboard')
  await waitFor(resultIsUp, 'a result')
  const pyCharmOut = await mainEval(`process.mainModule.require('electron').clipboard.readHTML()`)
  check('converted, the PyCharm copy is highlighted', pyCharmOut.includes('<span class="hljs-keyword">def</span>'), pyCharmOut.slice(0, 300))
  await dismiss()
  await waitFor(`!!${EDITOR}`, 'the edit pane to come back')
  await startOver()

  // An answer an AI wrote (the owner's report): prose, then markdown with
  // fenced code. It opened as one Python block, fences and `##` as text.
  const aiAnswer = "Here's a script that does what you asked.\nIt reads the file and prints each line.\n\n## The script\n\n```python\nimport sys\n\ndef main(path):\n    with open(path) as f:\n        for line in f:\n            print(line.rstrip())\n```\n\nThat should work.\n"
  await paste('.dropzone', aiAnswer)
  await waitFor(`!!${EDITOR}`, 'the edit pane')
  const fromAi = await js(`${EDITOR}.editor.getHTML()`)
  check(
    'a pasted AI answer opens as markdown, its code block in Python',
    fromAi.includes('<h2>The script</h2>') && fromAi.includes('<code class="language-python">import sys') && !fromAi.includes('```'),
    fromAi.slice(0, 300),
  )
  // The same answer pasted into the open pane, at its end, is formatted too.
  await js(`${EDITOR}.editor.commands.focus('end')`)
  await paste('.clip-pane__editor .ProseMirror', aiAnswer)
  await waitFor(`(${EDITOR}.editor.getHTML().match(/<h2>/g) ?? []).length === 2`, 'the second answer to be pasted formatted')
  const intoPane = await js(`${EDITOR}.editor.getHTML()`)
  check('markdown pasted into the open pane arrives formatted', !intoPane.includes('```') && (intoPane.match(/language-python/g) ?? []).length === 2, intoPane.slice(-300))
  await startOver()

  // Edits in the pane survive a result being shown and dismissed.
  await paste('.dropzone', '# Title\n\nOriginal body.')
  await waitFor(`!!${EDITOR}`, 'the edit pane')
  await selectTarget('Markdown')

  // At the size the window opens at, the formatting toolbar is one row.
  const bar = await js(`(() => {
    const t = document.querySelector('.clip-pane__toolbar')
    // Page coordinates: offsetTop is relative to the nearest positioned
    // ancestor, which the Formula and Diagram menus are.
    const ctl = [...t.querySelectorAll('button, select')].map((b) => b.getBoundingClientRect())
    const tops = ctl.map((r) => Math.round(r.top))
    const rows = new Set(tops).size
    const used = Math.max(...ctl.map((r) => r.right)) - Math.min(...ctl.map((r) => r.left))
    const wrap = t.style.flexWrap
    t.style.flexWrap = 'nowrap'
    const needed = t.scrollWidth
    t.style.flexWrap = wrap
    return { rows, controls: tops.length, used, toolbarWidth: t.clientWidth, needed, windowWidth: window.outerWidth, innerWidth: window.innerWidth }
  })()`)
  // The visible one: the hidden render window is a window too.
  const size = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).getSize()`)
  console.log(`note  toolbar ${JSON.stringify(bar)}, window ${JSON.stringify(size)}`)
  check('the editor toolbar fits on one row at the default window size', bar.rows === 1, `${bar.rows} rows; the toolbar needs ${bar.needed} px and has ${bar.toolbarWidth}, so the window needs about ${size[0] + bar.needed - bar.toolbarWidth} px wide`)
  await typeIntoEditor('<p>EDITED LINE</p>')
  out = await convert()
  check('a conversion uses the edits in the pane', out.text?.includes('EDITED LINE'), JSON.stringify(out))
  await dismiss()
  await waitFor(`!!${EDITOR}`, 'the edit pane to come back')
  check('edits are still in the pane after Done', (await editorText())?.includes('EDITED LINE'), await editorText())
  out = await convert()
  check('converting again still uses the edits', out.text?.includes('EDITED LINE'), JSON.stringify(out))
  await dismiss()

  // ...including a result that had nothing to do with converting.
  await typeIntoEditor('<p>SECOND EDIT</p>')
  await paste('.app__main', 'http://127.0.0.1:9/nothing-listens-here')
  await waitFor(resultIsUp, 'the failed URL to be reported')
  await dismiss()
  await waitFor(`!!${EDITOR}`, 'the edit pane to come back')
  check('edits survive an unrelated error screen', (await editorText())?.includes('SECOND EDIT'), await editorText())
  await startOver()

  // A file opened in the pane and then changed on disk: edits win, and the
  // app says the disk moved on instead of deciding for the user.
  const doc = join(work, 'doc.md')
  writeAt(doc, 'ALPHA text.\n')
  await dropFile(doc, 'doc.md')
  await click('Edit')
  await waitFor(`!!${EDITOR}`, 'the file to open in the pane')
  await typeIntoEditor('<p>MY EDIT</p>')
  check('no notice while the file is untouched', !/changed on disk/.test(await noticeText()), await noticeText())
  writeAt(doc, 'BETA text.\n')
  await windowRegainsFocus()
  await waitFor(`/changed on disk/.test(document.querySelector('.app__main').textContent)`, 'the changed-on-disk notice')
  check('a notice says the file changed on disk and offers a reload', /doc\.md changed on disk\. Reload\?/.test(await noticeText()), await noticeText())
  out = await convert()
  check('edits win: the conversion uses the pane, not the changed file', out.text?.includes('ALPHA') && out.text?.includes('MY EDIT') && !out.text?.includes('BETA'), JSON.stringify(out))
  await dismiss()
  check('the notice is still there after the conversion', /changed on disk/.test(await noticeText()), await noticeText())

  await click('Reload from disk')
  await waitFor(`${EDITOR}?.textContent.includes('BETA')`, 'the pane to show the file as it is now')
  check('reload replaces the pane with the file on disk', !(await editorText()).includes('MY EDIT'), await editorText())
  check('reload clears the notice', !/changed on disk/.test(await noticeText()), await noticeText())

  await typeIntoEditor('<p>KEEP ME</p>')
  writeAt(doc, 'GAMMA text.\n')
  await windowRegainsFocus()
  await waitFor(`/changed on disk/.test(document.querySelector('.app__main').textContent)`, 'the notice, again')
  await click('Keep my edits')
  await waitFor(`!/changed on disk/.test(document.querySelector('.app__main').textContent)`, 'the notice to go')
  check('keeping the edits leaves the pane alone', (await editorText()).includes('KEEP ME') && !(await editorText()).includes('GAMMA'), await editorText())
  await windowRegainsFocus()
  await sleep(400)
  check('and the notice stays gone until the file changes again', !/changed on disk/.test(await noticeText()), await noticeText())

  // Ctrl+S on a file open in the pane saves a COPY in its own format, and the
  // original can never be the destination: the dialog opens on notes-1.md,
  // and the original typed back in is refused, with a warning, until another
  // name is given. The original keeps its front matter, which the converter drops.
  {
    await startOver()
    const original = join(work, 'notes.md')
    const copy = join(work, 'notes-copy.md')
    const before = '---\ntitle: Notes\n---\n\n# Notes\n\nOriginal body.\n'
    writeAt(original, before)
    await dropFile(original, 'notes.md')
    await click('Edit')
    await waitFor(`!!${EDITOR}`, 'notes.md to open in the pane')
    await typeIntoEditor('<p>SAVED EDIT</p>')
    // The system dialogs, answered from here: the original twice, then a new name.
    await mainEval(`(() => {
      const { dialog } = process.mainModule.require('electron')
      const answers = ${JSON.stringify([original, original, copy])}
      globalThis.__dialogs = { saveDialog: dialog.showSaveDialog, messageBox: dialog.showMessageBox, offered: [], warned: [] }
      dialog.showSaveDialog = async (...args) => {
        globalThis.__dialogs.offered.push(args.at(-1).defaultPath)
        const filePath = answers.shift()
        return filePath ? { canceled: false, filePath } : { canceled: true, filePath: '' }
      }
      dialog.showMessageBox = async (...args) => {
        globalThis.__dialogs.warned.push(args.at(-1).message)
        return { response: 0, checkboxChecked: false }
      }
    })()`)
    try {
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`)
      await waitFor(resultIsUp, 'the copy to be saved')
      const seen = await mainEval('globalThis.__dialogs')
      check('Ctrl+S opens the save dialog on a new name, never the original', seen.offered[0] === join(work, 'notes-1.md'), JSON.stringify(seen.offered))
      check(
        'the original typed back in is refused with a warning, twice, and the dialog asked again each time',
        seen.warned.length === 2 && seen.offered.length === 3 && /notes\.md is a file you added/.test(seen.warned[0]),
        JSON.stringify(seen),
      )
      check('the original is byte for byte as it was, front matter and all', readFileSync(original, 'utf8') === before, readFileSync(original, 'utf8'))
      const saved = existsSync(copy) ? readFileSync(copy, 'utf8') : ''
      check('the copy is Markdown with the edits', saved.includes('SAVED EDIT') && saved.includes('# Notes'), saved.slice(0, 200))
      // With the result on screen there is nothing open to save: Ctrl+S again does nothing.
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`)
      await sleep(400)
      check('Ctrl+S on the result screen opens no second dialog', (await mainEval('globalThis.__dialogs.offered.length')) === 3, JSON.stringify(await mainEval('globalThis.__dialogs.offered')))
      await dismiss()
      await waitFor(`!!${EDITOR}`, 'the edit pane to come back')

      // Pasted material has no file of its own: Ctrl+S does nothing.
      await startOver()
      await paste('.dropzone', '# Pasted\n\nNot a file.')
      await waitFor(`!!${EDITOR}`, 'the edit pane')
      await mainEval('globalThis.__dialogs.offered.length = 0')
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`)
      await sleep(400)
      check('Ctrl+S on pasted material opens no dialog', (await mainEval('globalThis.__dialogs.offered.length')) === 0 && !(await js(resultIsUp)), '')
    } finally {
      await mainEval(`(() => {
        const { dialog } = process.mainModule.require('electron')
        dialog.showSaveDialog = globalThis.__dialogs.saveDialog
        dialog.showMessageBox = globalThis.__dialogs.messageBox
      })()`)
    }
  }

  // An .svg file (spec D10): a picture, so no Embed/OCR choice and no text
  // targets; the editor shows it as an image; Word gets a PNG copy of it.
  {
    await startOver()
    const plan = join(ROOT, 'tests', 'corpus', 'reading-room-plan.svg')
    await js(
      `(() => { const dt=new DataTransfer(); dt.setData('text/uri-list', ${JSON.stringify(pathToFileURL(plan).href)}); document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})) })()`,
    )
    await waitFor(`[...document.querySelectorAll('.card__name')].some(e=>e.textContent.includes('reading-room-plan.svg'))`, 'the SVG to load')
    const card = await js(`(() => { const s=[...document.querySelectorAll('.card select')][0]; return { detected: s?.selectedOptions[0]?.textContent, chips: [...document.querySelectorAll('.card .chip')].map(c=>c.textContent.trim()) } })()`)
    check('an .svg is detected as an SVG image, with no Embed/OCR choice', card.detected === 'SVG image' && !card.chips.includes('OCR'), JSON.stringify(card))
    const markdownOff = await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Markdown')?.disabled ?? true`)
    check('an .svg cannot go to Markdown', markdownOff === true, 'Markdown offered')
    await click('Edit')
    await waitFor(`!!document.querySelector('.clip-pane__editor img[src^="data:image/svg+xml;base64,"]')`, 'the SVG in the editor')
    await waitFor(`document.querySelector('.clip-pane__editor img[src^="data:image/svg+xml"]').naturalWidth > 0`, 'the SVG to be drawn')
    const shown = await js(`(() => { const i=document.querySelector('.clip-pane__editor img[src^="data:image/svg+xml"]'); return { w: i.naturalWidth, h: i.naturalHeight, svgInPage: !!document.querySelector('.clip-pane__editor svg') } })()`)
    check('the editor shows the SVG as an image', shown.w === 480 && shown.h === 300 && !shown.svgInPage, JSON.stringify(shown))
    // Converted to the clipboard as HTML, the picture goes as a PNG: Word and Outlook show no pasted SVG.
    await selectTarget('HTML')
    await click('Convert to clipboard')
    await waitFor(resultIsUp, 'a result')
    const pasted = await mainEval(`(() => { const { clipboard } = process.mainModule.require('electron'); return clipboard.readHTML() })()`)
    check('converted to the clipboard, the SVG is a PNG picture and no SVG is left', /<img[^>]+src="data:image\/png;base64,/.test(pasted) && !pasted.includes('svg+xml'), pasted.slice(0, 200))
    await dismiss()
    const svgInputs = await js(`window.api.loadUriList(${JSON.stringify(pathToFileURL(plan).href)})`)
    const svgOut = join(work, 'svg-out')
    mkdirSync(svgOut)
    const svgItems = svgInputs.map((i) => ({ base64: '', handle: i.handle, filename: i.filename, source: 'svg' }))
    const svgBatch = await js(`window.api.convertBatch(${JSON.stringify({ items: svgItems, target: 'docx', outDir: svgOut })})`)
    const row = svgBatch.rows[0]
    const docx = row?.status === 'saved' ? readFileSync(row.path).toString('latin1') : ''
    check('it converts to Word with PNG media and no SVG', /word\/media\/[^\0]*?\.png/.test(docx) && !/svg\+xml|media\/[^\0]*?\.svg/.test(docx), JSON.stringify(row))
  }

  // A TIFF and an EMF opened on their own (they used to be read as text, and came out as
  // garbage): a picture a page and a drawing, shown in the editor by copies the page can show.
  for (const [file, detected, ocr, copy, count] of [
    ['reading-room-lease.tiff', 'Image', true, ['data:image/png;', 'data:image/jpeg;'], 3],
    ['reading-room-floor-plan.emf', 'EMF/WMF drawing', false, ['data:image/svg+xml;'], 1],
  ]) {
    await startOver()
    const path = join(ROOT, 'tests', 'corpus', file)
    await js(
      `(() => { const dt=new DataTransfer(); dt.setData('text/uri-list', ${JSON.stringify(pathToFileURL(path).href)}); document.querySelector('.dropzone').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true})) })()`,
    )
    await waitFor(`[...document.querySelectorAll('.card__name')].some(e=>e.textContent.includes(${JSON.stringify(file)}))`, `${file} to load`)
    const card = await js(`(() => { const s=[...document.querySelectorAll('.card select')][0]; return { detected: s?.selectedOptions[0]?.textContent, chips: [...document.querySelectorAll('.card .chip')].map(c=>c.textContent.trim()) } })()`)
    check(`${file} is detected as ${detected}, ${ocr ? 'with' : 'without'} the OCR choice`, card.detected === detected && card.chips.some((c) => c.startsWith('OCR')) === ocr, JSON.stringify(card))
    await click('Edit')
    const shownExpr = `[...document.querySelectorAll('.clip-pane__editor img')].filter(i=>${JSON.stringify(copy)}.some(p=>(i.getAttribute('src')||'').startsWith(p)) && i.naturalWidth>0).length`
    await waitFor(`${shownExpr} === ${count}`, `${file} shown in the editor`)
    const kept = await js(`[...document.querySelectorAll('.clip-pane__editor img')].length`)
    check(`the editor shows ${file} by ${count} cop${count === 1 ? 'y' : 'ies'} it can draw`, kept === count, String(kept))
  }

  // The batch path, straight through the bridge. Naming the output folder
  // skips the folder dialog, which is how "retry" calls it. One file changed
  // after it was added, one deleted: the first converts as it is now, the
  // second costs its own row and nothing else.
  const kept = join(work, 'kept.md')
  const gone = join(work, 'gone.md')
  writeAt(kept, 'batch OLD\n')
  writeAt(gone, 'doomed\n')
  const uris = [kept, gone].map((f) => pathToFileURL(f).href).join('\n')
  const inputs = await js(`window.api.loadUriList(${JSON.stringify(uris)})`)
  check('files loaded from disk carry a handle', inputs.every((i) => typeof i.handle === 'string'), JSON.stringify(inputs).slice(0, 200))
  writeAt(kept, 'batch NEW\n')
  unlinkSync(gone)
  const outDir = join(work, 'out')
  mkdirSync(outDir)
  const items = inputs.map((i) => ({ base64: '', handle: i.handle, filename: i.filename, source: 'md' }))
  const batch = await js(`window.api.convertBatch(${JSON.stringify({ items, target: 'txt', outDir })})`)
  const [first, second] = batch.rows
  check('a batch converts a changed file as it is now', first.status === 'saved' && readFileSync(first.path, 'utf8').includes('batch NEW'), JSON.stringify(first))
  check('a batch reports a deleted file on its own row', second.status === 'error' && /gone\.md/.test(second.message), JSON.stringify(second))

  // The Diagrams choice starts from the setting at every start, and a change
  // on the screen is for the session only (settings spec 6, replacing 2a's
  // "resets on restart"). It was left on PNG above; a reload starts the page
  // afresh, as a restart does, and it is back to the setting, Sharp (SVG).
  const reopenDiagrams = async () => {
    await js('location.reload()')
    await sleep(500)
    await waitFor(`!!document.querySelector('.dropzone')`, 'the app to load again')
    await dropFile(join(ROOT, 'tests', 'corpus', 'diagram-notes.md'), 'diagram-notes.md')
    await click('PDF')
    return choice('Diagrams and formulas')
  }
  diagramsChoice = await reopenDiagrams()
  check('after a restart it is the setting, Sharp (SVG), again', diagramsChoice?.value === 'svg', JSON.stringify(diagramsChoice))
  const savedRendered = () => JSON.parse(readFileSync(settingsFile, 'utf8')).rendered?.format ?? 'svg'
  check('a choice on the screen is not written to the settings', savedRendered() === 'svg', readFileSync(settingsFile, 'utf8'))

  // A changed setting reaches a screen value left alone, at once.
  const set = await js(`window.api.setSetting('rendered.format', 'png')`)
  check('a setting can be changed', set?.ok === true && savedRendered() === 'png', JSON.stringify(set))
  for (let i = 0; i < 20 && (await choice('Diagrams and formulas'))?.value !== 'png'; i++) await sleep(100)
  check('the screen follows a changed setting it was left at', (await choice('Diagrams and formulas'))?.value === 'png', JSON.stringify(await choice('Diagrams and formulas')))

  // Changed on the screen, then restarted: back to the setting, which is unchanged.
  await choose('Diagrams and formulas', 'svg')
  diagramsChoice = await reopenDiagrams()
  check('the toolbar starts from the setting after a restart', diagramsChoice?.value === 'png', JSON.stringify(diagramsChoice))
  check('the screen change was never saved', savedRendered() === 'png', readFileSync(settingsFile, 'utf8'))
  // Settings → Web, fetching off: a pasted web picture is its description, with
  // one notice, and nothing is fetched (the address could not be anyway).
  await js(`window.api.setSetting('web.fetchPictures', false)`)
  const pasted = await js(`window.api.sanitizeHtml('<p>Sales</p><p><img src="https://example.invalid/chart.png" alt="chart"></p>')`)
  check(
    'with fetching off, a pasted web picture is its description, with a notice',
    pasted?.html?.includes('[image: chart]') && pasted.notice === '1 web picture was not fetched (Settings → Web)',
    JSON.stringify(pasted),
  )
  const reset = await js(`window.api.resetSettings()`)
  check('resetting through the bridge puts the defaults back', reset?.ok === true && reset.settings.rendered.format === 'svg', JSON.stringify(reset))

  /* ------------- Settings, through the dialog and across a restart ------------- */
  // Settings spec 8.1. The screen still holds diagram-notes.md, going to PDF.
  const saved = () => JSON.parse(readFileSync(settingsFile, 'utf8'))
  const inDialog = (expression) => js(`(() => { const d = document.querySelector('dialog.settings[open]'); return ${expression} })()`)
  const openTab = async (name) => {
    await js(`[...document.querySelectorAll('dialog.settings [role=tab]')].find((t) => t.textContent === ${JSON.stringify(name)}).click()`)
    await waitFor(`document.querySelector('dialog.settings [role=tab][aria-selected=true]')?.textContent === ${JSON.stringify(name)}`, `the ${name} section`)
  }
  /** Set a dialog select (by its setting) or click a radio (by its label). */
  const setInDialog = async (key, value) => {
    await waitFor(`!!document.querySelector('dialog.settings select[data-setting=${JSON.stringify(key)}]')`, `the ${key} control`)
    await js(`(() => { const s=document.querySelector('dialog.settings select[data-setting=${JSON.stringify(key)}]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change',{bubbles:true})) })()`)
    await waitFor(`document.querySelector('.settings__status')?.textContent === 'Saved'`, `${key} to be saved`)
  }
  const clickRadio = async (label) => {
    // The dialog draws its controls once it has the settings.
    await waitFor(`[...document.querySelectorAll('dialog.settings label')].some((l) => l.textContent.trim() === ${JSON.stringify(label)})`, `the "${label}" choice`)
    await js(`[...document.querySelectorAll('dialog.settings label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`)
    await waitFor(`document.querySelector('.settings__status')?.textContent === 'Saved'`, `${label} to be saved`)
  }
  const closeDialog = async () => {
    await pressEscape()
    await waitFor(`!document.querySelector('dialog.settings')`, 'the Settings dialog to close')
  }
  const resizeTo = (w, h) =>
    mainEval(
      `(() => { const w = process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible() && w.getTitle().startsWith('Document Converter')); w.setContentSize(${w}, ${h}); return w.getContentSize() })()`,
    )
  const openFromGear = async () => {
    await js(`document.querySelector('button[aria-label="Settings"]').focus()`)
    await press('Settings')
    await waitFor(dialogOpen, 'the Settings dialog to open from the gear')
  }

  // Escape gives the focus back to the conversion screen's gear, too.
  await openFromGear()
  await closeDialog()
  check('Escape gives the focus back to the gear', await js(`document.activeElement?.getAttribute('aria-label') === 'Settings'`), await js(`document.activeElement?.outerHTML.slice(0, 120)`))

  // At the window's smallest, 560×480: the sections are a row of tabs and
  // nothing scrolls sideways, in any section.
  const narrowSize = await resizeTo(560, 480)
  await waitFor(`innerWidth === 560`, 'the window to be 560 wide')
  await openFromGear()
  const narrow = []
  for (const name of ['Pictures', 'Web', 'Formulas & diagrams', 'Code', 'Pages', 'Reading', 'OCR']) {
    await openTab(name)
    narrow.push(
      await inDialog(
        `(() => { const p = d.querySelector('[role=tabpanel]'); const tabs = [...d.querySelectorAll('[role=tab]')]; const box = d.getBoundingClientRect(); return { name: ${JSON.stringify(name)}, orientation: d.querySelector('[role=tablist]').getAttribute('aria-orientation'), tabsShown: tabs.every((t) => { const r = t.getBoundingClientRect(); return r.width > 0 && r.left >= box.left && r.right <= box.right }), page: document.documentElement.scrollWidth <= document.documentElement.clientWidth, panel: p.scrollWidth <= p.clientWidth } })()`,
      ),
    )
  }
  check(
    'at 560×480 the sections are tabs and nothing scrolls sideways',
    JSON.stringify(narrowSize) === '[560,480]' && narrow.every((n) => n.orientation === 'horizontal' && n.tabsShown && n.page && n.panel),
    JSON.stringify({ narrowSize, narrow }),
  )
  await shot('settings-560x480')
  await closeDialog()
  await resizeTo(1040, 700)
  await waitFor(`innerWidth === 1040`, 'the window to be 1040 wide again')

  // A change in the dialog is saved at once; the toolbar, left alone, follows.
  await openFromGear()
  await clickRadio('PNG (exact)')
  await openTab('Pages')
  await setInDialog('pdf.pageSize', 'Legal')
  check('the dialog saves each change to the file', saved().pictures?.format === 'png' && saved().pdf?.pageSize === 'Legal', JSON.stringify(saved()))
  await closeDialog()
  check('the toolbar follows a changed setting it was left at', (await choice('Page'))?.value === 'Legal', JSON.stringify(await choice('Page')))
  // A toolbar change is this session's: not saved, and kept while its control is hidden.
  await choose('Page', 'Tabloid')
  check('a toolbar change is not saved', saved().pdf?.pageSize === 'Legal', JSON.stringify(saved()))
  // Word has the page size too (owner, 2026-10-17): the same session choice, without Zoom.
  await click('Word')
  check('Word offers the page size, the same session choice as PDF', (await choice('Page'))?.value === 'Tabloid' && (await choice('Zoom')) === null, JSON.stringify(await choice('Page')))
  await click('Markdown')
  check('the page size is not offered for Markdown', (await choice('Page')) === null, 'shown for Markdown')
  await click('PDF')
  check('a hidden toolbar control keeps its session value', (await choice('Page'))?.value === 'Tabloid', JSON.stringify(await choice('Page')))
  // Orientation starts at Automatic (orientation.ts) and has no setting: a toolbar change is this session's.
  check('the orientation starts at Automatic', (await choice('Orientation'))?.text === 'Automatic', JSON.stringify(await choice('Orientation')))
  await choose('Orientation', 'landscape')
  check('an orientation change is not saved', saved().pdf?.landscape === undefined && saved().pdf?.orientation === undefined, JSON.stringify(saved()))
  // Word has the orientation too (its page turns as the PDF's), the same session choice, on its own.
  await click('Word')
  check('Word offers the orientation, the same choice as PDF', (await choice('Orientation'))?.value === 'landscape' && (await choice('Zoom')) === null, JSON.stringify(await choice('Orientation')))
  await click('PDF')

  // Settings → OCR. A downloaded pack stands in as an empty file in this run's
  // profile (never the real one): Remove only deletes it, nothing reads it.
  const pack = join(profile, 'ocr', 'deu.traineddata')
  mkdirSync(dirname(pack), { recursive: true })
  writeFileSync(pack, '')
  await openFromGear()
  await openTab('OCR')
  await waitFor(`!!document.querySelector('dialog.settings [data-language="deu"]')`, 'German among the installed languages')
  await setInDialog('ocr.language', 'deu')
  const packs = await inDialog(`[...d.querySelectorAll('.ocr-packs__item')].map((i) => ({ code: i.dataset.language, text: i.textContent, remove: !!i.querySelector('button') }))`)
  check(
    'OCR lists the installed languages; English is included and has no Remove',
    // German's size is the pack's recorded one, not the stand-in's.
    packs?.length === 2 &&
      JSON.stringify(packs[0]) === JSON.stringify({ code: 'eng', text: 'EnglishIncluded', remove: false }) &&
      packs[1].code === 'deu' &&
      /^German[\d.]+ MBRemove$/.test(packs[1].text) &&
      packs[1].remove,
    JSON.stringify(packs),
  )
  // Remove asks first, in the dialog, with the focus on Cancel. Escape (pressed
  // for real) and Cancel both back out of it and keep the pack.
  const askRemove = async () => {
    await js(`document.querySelector('dialog.settings button[aria-label="Remove German"]').click()`)
    await waitFor(`!!document.querySelector('dialog.settings .ocr-packs__confirm')`, 'the Remove question')
  }
  await askRemove()
  const asked = {
    question: await inDialog(`d.querySelector('.ocr-packs__confirm span').textContent`),
    focus: await js(`document.activeElement?.textContent`),
  }
  check(
    'Remove asks first, with the download size and the default, focus on Cancel',
    /^Remove German\? Getting it back needs a download \(about [\d.]+ MB\)\. The default language will become English\.$/.test(asked.question) &&
      asked.focus === 'Cancel',
    JSON.stringify(asked),
  )
  await pressEscape()
  await waitFor(`!document.querySelector('dialog.settings .ocr-packs__confirm')`, 'Escape to back out of the Remove question')
  check(
    'Escape backs out of the Remove question, not the dialog, and keeps the pack',
    (await js(dialogOpen)) && existsSync(pack) && (await js(`document.activeElement?.getAttribute('aria-label')`)) === 'Remove German',
    JSON.stringify({ open: await js(dialogOpen), onDisk: existsSync(pack), focus: await js(`document.activeElement?.outerHTML.slice(0, 120)`) }),
  )
  await askRemove()
  const answer = (text) =>
    js(`[...document.querySelectorAll('dialog.settings .ocr-packs__confirm button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`)
  await answer('Cancel')
  await waitFor(`!document.querySelector('dialog.settings .ocr-packs__confirm')`, 'Cancel to back out of the Remove question')
  check(
    'Cancel keeps the pack',
    existsSync(pack) && (await inDialog(`!!d.querySelector('[data-language="deu"]')`)),
    JSON.stringify({ onDisk: existsSync(pack) }),
  )
  await askRemove()
  await answer('Remove')
  await waitFor(`!document.querySelector('dialog.settings [data-language="deu"]')`, 'German to be removed')
  const removed = {
    status: await js(`document.querySelector('.settings__status').textContent`),
    shown: await js(`document.querySelector('dialog.settings select[data-setting="ocr.language"]').value`),
    inForce: (await js(`window.api.getSettings()`)).ocr.language,
    file: saved().ocr?.language,
    onDisk: existsSync(pack),
  }
  check(
    'Remove deletes the pack and the default falls back to English, saying so',
    removed.status === 'German is removed. The default language is now English.' &&
      removed.shown === 'eng' &&
      removed.inForce === 'eng' &&
      !removed.onDisk,
    JSON.stringify(removed),
  )
  check('the file keeps German, for when it is installed again', removed.file === 'deu', JSON.stringify(saved()))
  await closeDialog()

  // A restart: the app quits and starts again on the same profile.
  await stopApp()
  app = spawnApp()
  await connect()
  await waitFor(`!!document.querySelector('.dropzone')`, 'the app to load after a restart')
  await click('Settings')
  await waitFor(dialogOpen, 'the Settings dialog to open after a restart')
  await waitFor(`!!document.querySelector('dialog.settings input[type=radio]')`, 'the dialog to show the settings')
  const pictures = await inDialog(`d.querySelector('input[type=radio]:checked')?.value`)
  await openTab('Pages')
  const pageSetting = await inDialog(`d.querySelector('select[data-setting="pdf.pageSize"]').value`)
  check('a change in the dialog survives a restart', pictures === 'png' && pageSetting === 'Legal', JSON.stringify({ pictures, pageSetting }))
  await closeDialog()
  await dropFile(join(ROOT, 'tests', 'corpus', 'diagram-notes.md'), 'diagram-notes.md')
  await click('PDF')
  check('after a restart the toolbar starts from the setting, not the last session', (await choice('Page'))?.value === 'Legal', JSON.stringify(await choice('Page')))
  check('after a restart the orientation is Automatic again', (await choice('Orientation'))?.value === 'auto', JSON.stringify(await choice('Orientation')))

  // Reset all, in the dialog, after its confirm: the file holds no choices,
  // the dialog shows the defaults and the toolbar, left alone, follows.
  await openFromGear()
  await click('Reset all settings…')
  await click('Reset all')
  await waitFor(`document.querySelector('.settings__status')?.textContent === 'Every setting is back to its default'`, 'Reset all')
  const afterReset = saved()
  const shownAfter = await inDialog(`d.querySelector('input[type=radio]:checked')?.value`)
  check(
    'Reset all puts every setting back to its default',
    JSON.stringify(afterReset) === '{"version":1}' && shownAfter === 'auto',
    JSON.stringify({ afterReset, shownAfter }),
  )
  await closeDialog()
  check('the toolbar follows Reset all', (await choice('Page'))?.value === 'Letter', JSON.stringify(await choice('Page')))

  // Help → Sample Documents: each opens as an untitled copy (named for the
  // sample, no file behind it), a Markdown one in the editor with every
  // diagram and formula drawn, the SVG one as an added picture.
  await startOver()
  const SAMPLES = [
    ['engineering', 'Engineering Design Note', 'Ferrow Mill Footbridge'],
    ['software', 'Software Design Specification', 'Heron Sync Service'],
    ['lab', 'Lab Report', 'Crystal Violet Fading'],
    ['meeting', 'Meeting Summary', 'Office Move Planning'],
  ]
  const openSample = (id) => mainEval(`process.mainModule.require('electron').Menu.getApplicationMenu().getMenuItemById('sample-${id}').click()`)
  for (const [id, name, heading] of SAMPLES) {
    await openSample(id)
    await waitFor(`document.querySelector('.clip-pane .card__name')?.textContent === ${JSON.stringify(`${name} (sample, untitled)`)}`, `the ${name} sample to open in the editor`)
    await waitFor(`!!${EDITOR}?.querySelector('h1')?.textContent.includes(${JSON.stringify(heading)})`, `the ${name} sample's heading`)
    // For a person to look at (UI_SHOTS): the window at its opening size, 1040 x 700.
    if (process.env.UI_SHOTS) {
      await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setContentSize(1040, 700)`)
      await sleep(1500)
    }
    await shot(`sample-${id}`)
    // Every drawn block, scrolled to so it is drawn, must come out a picture.
    const blocks = await js(`document.querySelectorAll('.clip-pane__editor .rb').length`)
    let drawn = 0
    for (let i = 0; i < blocks; i++) {
      await js(`document.querySelectorAll('.clip-pane__editor .rb')[${i}].scrollIntoView({ block: 'center' })`)
      for (let k = 0; k < 100; k++) {
        if (await js(`!!document.querySelectorAll('.clip-pane__editor .rb')[${i}].querySelector('.rb__picture img')`)) {
          drawn++
          if (i === 0) await shot(`sample-${id}-first-block`)
          break
        }
        await sleep(100)
      }
    }
    const errors = await js(`document.querySelectorAll('.clip-pane__editor .rb__error').length`)
    check(`Help → Sample Documents → ${name} opens an untitled copy in the editor, every block drawn`, blocks > 0 && drawn === blocks && errors === 0, JSON.stringify({ blocks, drawn, errors }))
    await startOver()
  }
  // A sample converts like any edited document; it was never a file, so nothing is reloaded or watched.
  await openSample('engineering')
  await waitFor(`!!${EDITOR}?.querySelector('h1')`, 'the engineering sample to open again')
  await click('Markdown')
  const sampleOut = await convert()
  check('a sample converts from the editor', (sampleOut.text ?? '').includes('# Ferrow Mill Footbridge: Deck Retrofit'), JSON.stringify(sampleOut).slice(0, 200))
  await dismiss()
  await windowRegainsFocus()
  await sleep(300)
  check('a sample is never flagged as changed on disk', !(await noticeText()).includes('changed on disk'), await noticeText())
  await startOver()
  await openSample('architecture')
  await waitFor(`[...document.querySelectorAll('.card__name')].some((e) => e.textContent === 'Architecture Diagram (sample, untitled)')`, 'the SVG sample to be added')
  await shot('sample-architecture')
  check('Help → Sample Documents → Architecture Diagram (SVG) adds the picture as an untitled copy', !(await js(`!!document.querySelector('.clip-pane')`)), 'the editor opened')

  // The start screen's Sample documents link, by real keys: Down opens it on
  // the first sample, Escape closes it back to the link, Down Down Enter opens
  // the Lab Report as the Help menu's item does.
  await startOver()
  const SAMPLE_LINK = `document.querySelector('.sample-menu button[aria-haspopup="menu"]')`
  const focused = () => js(`document.activeElement?.textContent ?? null`)
  const enter = async () => {
    // Enter with its text, as a keyboard sends it: a button is pressed on the character, not the raw key.
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  }
  await js(`${SAMPLE_LINK}.focus()`)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await waitFor(`!!document.querySelector('.sample-menu [role="menu"]')`, 'the Sample documents menu')
  const offered = await js(`[...document.querySelectorAll('.sample-menu [role="menuitem"]')].map((e) => e.textContent)`)
  check(
    'the start screen offers the Help menu\'s samples, Down opening it on the first',
    JSON.stringify(offered) === JSON.stringify([...SAMPLES.map(([, name]) => name), 'Architecture Diagram (SVG)']) && (await focused()) === 'Engineering Design Note',
    JSON.stringify({ offered, focused: await focused() }),
  )
  await shot('sample-menu')
  await pressKey('Escape', 'Escape', 27)
  check(
    'Escape closes the Sample documents menu back to its link',
    (await js(`!document.querySelector('.sample-menu [role="menu"]')`)) && (await focused()) === 'Sample documents',
    String(await focused()),
  )
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await waitFor(`document.activeElement?.getAttribute('role') === 'menuitem'`, 'the first sample to take the focus')
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await pressKey('ArrowDown', 'ArrowDown', 40)
  await enter()
  await waitFor(`document.querySelector('.clip-pane .card__name')?.textContent === 'Lab Report (sample, untitled)'`, 'the Lab Report to open from the start screen')
  await waitFor(`!!${EDITOR}?.querySelector('h1')?.textContent.includes('Crystal Violet Fading')`, "the Lab Report's heading")
  check('the start screen\'s Sample documents link opens a sample as the Help menu does', true)

  // At the window's smallest the toolbar wraps to three rows; the editor
  // stays inside its card (it ran out under the conversion card when the
  // card's floor was one toolbar row's worth).
  const card = () => js(`(() => { const c = document.querySelector('.clip-pane').getBoundingClientRect(); const e = document.querySelector('.clip-pane__editor').getBoundingClientRect(); const t = document.querySelector('.clip-pane__toolbar').getBoundingClientRect(); return { card: [Math.round(c.top), Math.round(c.bottom)], editor: [Math.round(e.top), Math.round(e.bottom)], toolbarRows: Math.round(t.height), inside: e.top >= c.top && e.bottom <= c.bottom + 0.5 && e.height >= 159 } })()`)
  await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().find((w) => w.isVisible()).setContentSize(560, 480)`)
  await waitFor(`innerWidth === 560`, 'the window to be 560 wide')
  await sleep(400)
  const narrowCard = await card()
  check('at 560×480 the editor, its toolbar wrapped, stays inside its card at its 10rem floor', narrowCard.inside, JSON.stringify(narrowCard))
} catch (err) {
  failures++
  console.log(`FAIL  ${err.message}`)
}

clearTimeout(watchdog)
console.log(failures === 0 ? '\nall UI state checks passed' : `\n${failures} UI state check(s) failed`)
await finish(failures === 0 ? 0 : 1)
