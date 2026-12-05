// Bubble — main process.
//
// Owns the window and one WebContentsView per tab (Electron 45's <webview>
// element exposes no scriptable methods and does not sync guest height, so
// guest views are created, positioned and destroyed here). Also owns the
// ad-blocker session, downloads, bookmarks storage, keyboard shortcuts for
// focused pages, and — on castlabs "Electron for Content Security" builds —
// the Widevine DRM components.
'use strict'

const { app, BrowserWindow, ipcMain, session, dialog, shell, Menu, Notification, WebContentsView, components } = require('electron')
const path = require('path')
const fs = require('fs')
const config = require('../config')
const { parseAddressBarInput } = require('../shared/parse-url')
const { applyAdBlock, isBlockedHost, getBlockedCount, getListSize } = require('./adblock')
const bookmarks = require('./bookmarks')

const IS_SMOKE = process.env.BUBBLE_SMOKE === '1'
const IS_RENDER_CHECK = process.argv.includes('--render-check')
// Diagnostic modes (CI / headless): skip single-instance lock and the
// Widevine component wait so runs are deterministic and fast.
const DIAG = IS_SMOKE || IS_RENDER_CHECK

app.setName(config.APP_NAME)

// Must be initialized before boot() runs (smoke checks read it synchronously).
const ENGINE = config.SEARCH_ENGINES[config.SEARCH_ENGINE] || { name: 'Google', url: 'https://www.google.com/search?q=' }

if (!app.requestSingleInstanceLock() && !DIAG) {
  app.quit()
} else {
  boot()
}

let uiWin = null

// tabId -> { view: WebContentsView, wc: webContents }
const guestViews = new Map()
// tabId -> guest webContents (from the guest preload handshake)
const guestByTab = new Map()
// tabId -> number of guest:hello messages (smoke diagnostics)
const helloCounts = new Map()
let activeTabId = null
let fullscreenTabId = null

// Content area rect inside the window, reported by the UI page (DIP).
let contentRect = { x: 8, y: 94, width: 1200, height: 600 }

function uiSend (channel, ...args) {
  if (uiWin && !uiWin.isDestroyed()) uiWin.webContents.send(channel, ...args)
}

function guestFor (tabId) {
  const wc = guestByTab.get(String(tabId))
  return (wc && !wc.isDestroyed()) ? wc : null
}

function activeGuest () {
  return activeTabId ? guestFor(activeTabId) : null
}

function findTabId (wc) {
  for (const [tabId, g] of guestByTab) {
    if (g === wc || (g && g.id === wc.id)) return tabId
  }
  return null
}

function ntpUrlFor (tabId, goUrl) {
  let s = config.NEWTAB_URL + '?tab=' + tabId
  if (goUrl) s += '&go=' + encodeURIComponent(goUrl)
  return s
}

// ---------------------------------------------------------------------------
// Guest views (one WebContentsView per open tab)

function applyBounds () {
  if (!uiWin || uiWin.isDestroyed()) return
  const [ww, wh] = uiWin.getContentSize()
  const rect = fullscreenTabId
    ? { x: 0, y: 0, width: ww, height: wh }
    : { x: Math.round(contentRect.x), y: Math.round(contentRect.y), width: Math.round(contentRect.width), height: Math.round(contentRect.height) }
  for (const [tabId, g] of guestViews) {
    if (tabId === fullscreenTabId) g.view.setBounds(rect)
    else if (tabId === activeTabId) g.view.setBounds(rect)
    else g.view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  }
}

function createGuestView (tabId, goUrl) {
  destroyGuestView(tabId)
  const view = new WebContentsView({
    webPreferences: {
      preload: config.GUEST_PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      partition: config.PARTITION
    }
  })
  view.setBackgroundColor(goUrl ? '#ffffff' : '#0f0f14')
  guestViews.set(String(tabId), { view, wc: view.webContents })
  uiWin.contentView.addChildView(view)
  wireGuest(view.webContents)
  view.webContents.loadURL(ntpUrlFor(tabId, goUrl))
  applyBounds()
  return view
}

function destroyGuestView (tabId) {
  const id = String(tabId)
  const g = guestViews.get(id)
  if (!g) return
  try { uiWin.contentView.removeChildView(g.view) } catch (_) { /* window may be closing */ }
  try { g.wc.close() } catch (_) { /* ignore */ }
  guestViews.delete(id)
  guestByTab.delete(id)
  helloCounts.delete(id)
  if (activeTabId === id) activeTabId = null
}

// ---------------------------------------------------------------------------
// Window

function pathToFileURL_ (p) {
  const { pathToFileURL } = require('url')
  return pathToFileURL(p).href
}

function createWindow () {
  uiWin = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 520,
    show: false,
    backgroundColor: '#0f0f14',
    title: config.APP_NAME,
    // Custom titlebar on Windows: our own tab strip, native window controls.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#101018', symbolColor: '#e9e9f2', height: 40 },
    webPreferences: {
      preload: config.UI_PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      // The UI preload needs to require() local modules (config, parsers);
      // sandboxed preloads may only require builtins. This affects only the
      // UI window — guest views stay fully sandboxed with no Node access.
      sandbox: false,
      spellcheck: config.SPELLCHECK
    },
    icon: config.ICON_PATH
  })

  uiWin.loadURL(pathToFileURL_(path.join(__dirname, '..', 'ui', 'index.html')))
  uiWin.once('ready-to-show', () => uiWin.show())
  uiWin.on('closed', () => { uiWin = null })

  // The UI page itself never opens windows; anything unexpected is denied.
  uiWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Mouse back/forward buttons (Windows).
  uiWin.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') doGuestAction({ a: 'back' })
    if (cmd === 'browser-forward') doGuestAction({ a: 'forward' })
  })

  // Dev diagnostics: `electron . --render-check` saves a screenshot of the
  // window after startup (used by the UI sanity check, headless).
  if (IS_RENDER_CHECK) {
    uiWin.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const info = await uiWin.webContents.executeJavaScript(`(() => {
            const wv = document.querySelector('webview')
            const content = document.getElementById('content')
            const r = content.getBoundingClientRect()
            return JSON.stringify({ webviewEls: document.querySelectorAll('webview').length, contentRect: { x: r.x, y: r.y, w: r.width, h: r.height } })
          })()`)
          console.log('RENDER_DIAG', info)
          const { webContents: WC } = require('electron')
          const guests = () => WC.getAllWebContents()
          const dumpGuests = async (label) => {
            for (const g of guests()) {
              let vp = null
              try { vp = await g.executeJavaScript('window.innerWidth + "x" + window.innerHeight') } catch (_) { vp = 'n/a' }
              const gi = await g.capturePage()
              console.log('RENDER_GUEST', label, g.id, g.getType(), JSON.stringify(gi.getSize()), 'viewport=' + vp, g.getURL())
            }
          }
          await dumpGuests('t0')
          const [x, y] = uiWin.getPosition()
          const [ww, wh] = uiWin.getSize()
          uiWin.setBounds({ x, y, width: ww - 14, height: wh - 14 })
          await new Promise((r) => setTimeout(r, 1200))
          await dumpGuests('t1')
          uiWin.setBounds({ x, y, width: ww, height: wh })
          await new Promise((r) => setTimeout(r, 1200))
          await dumpGuests('t2')
          const img = await uiWin.webContents.capturePage()
          fs.writeFileSync('.render-check.png', img.toPNG())
          // Ground truth: capture the actual screen (child WebContentsViews
          // are not part of the window's own capturePage output).
          const { desktopCapturer } = require('electron')
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1440, height: 900 } })
          if (sources[0]) fs.writeFileSync('.render-screen.png', sources[0].thumbnail.toPNG())
          console.log('RENDER_CHECK_SAVED', JSON.stringify(img.getSize()))
        } catch (err) {
          console.error('RENDER_CHECK_FAIL', err && err.message)
        }
        app.exit(0)
      }, 5000)
    })
  }
}

// ---------------------------------------------------------------------------
// Actions

function isGuestWc (wc) {
  for (const g of guestViews.values()) {
    if (g.wc === wc) return true
  }
  return false
}

/** Apply a guest-controlling action. `wc` is the guest to act on. */
function doGuestAction (action, wc) {
  const g = (wc && isGuestWc(wc)) ? wc : activeGuest()
  if (!g) return
  switch (action.a) {
    case 'back': if (g.canGoBack()) g.goBack(); break
    case 'forward': if (g.canGoForward()) g.goForward(); break
    case 'reload': g.reload(); break
    case 'stop': g.stop(); break
    case 'zoom-in': g.setZoomLevel(g.getZoomLevel() + 0.5); break
    case 'zoom-out': g.setZoomLevel(g.getZoomLevel() - 0.5); break
    case 'zoom-reset': g.setZoomLevel(0); break
    default: break
  }
}

/** Window-level actions are forwarded to the UI, which owns the tab strip. */
function forwardToUi (action) { uiSend('ui:action', action) }

ipcMain.on('ui:action', (event, action) => {
  if (!action || !action.a) return
  if (action.a === 'open-downloads') {
    shell.openPath(app.getPath('downloads'))
    return
  }
  doGuestAction(action, event.sender)
})

// Keyboard input while a page has focus arrives here, per guest webContents.
function handleGuestInput (wc, event, input) {
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return
  const ctrl = input.control || input.meta
  const key = input.key

  let guestAction = null
  let uiAction = null

  if (ctrl && (key === 't' || key === 'T') && !input.shift && !input.alt && !input.isAutoRepeat) uiAction = { a: 'new-tab' }
  else if (ctrl && (key === 'w' || key === 'W') && !input.shift && !input.isAutoRepeat) uiAction = { a: 'close-tab' }
  else if (ctrl && (key === 'l' || key === 'L') && !input.shift) uiAction = { a: 'focus-address' }
  else if (input.alt && (key === 'd' || key === 'D')) uiAction = { a: 'focus-address' }
  else if (key === 'F6' && !ctrl) uiAction = { a: 'focus-address' }
  else if (ctrl && key === 'Tab') uiAction = { a: input.shift ? 'prev-tab' : 'next-tab' }
  else if (ctrl && /^[1-9]$/.test(key)) uiAction = { a: 'tab-index', index: parseInt(key, 10) }
  else if (ctrl && (key === 'd' || key === 'D') && !input.shift) uiAction = { a: 'bookmark' }
  else if (ctrl && (key === 'r' || key === 'R')) guestAction = { a: 'reload' }
  else if (key === 'F5') guestAction = { a: 'reload' }
  else if (input.alt && key === 'ArrowLeft') guestAction = { a: 'back' }
  else if (input.alt && key === 'ArrowRight') guestAction = { a: 'forward' }
  else if (ctrl && (key === '=' || key === '+')) guestAction = { a: 'zoom-in' }
  else if (ctrl && (key === '-' || key === '_')) guestAction = { a: 'zoom-out' }
  else if (ctrl && key === '0') guestAction = { a: 'zoom-reset' }
  else if (key === 'F12' || (ctrl && input.shift && (key === 'i' || key === 'I'))) {
    wc.toggleDevTools()
    event.preventDefault()
    return
  }

  if (!guestAction && !uiAction) return
  event.preventDefault()
  if (guestAction) doGuestAction(guestAction, wc)
  if (uiAction) forwardToUi(uiAction)
}

// ---------------------------------------------------------------------------
// Guest wiring (attached to every guest view in createGuestView)

function wireGuest (wc) {
  // window.open / target=_blank / ctrl+click -> new Bubble tab, never a new
  // OS window. Non-web links (mailto:, tel:, …) go to the OS.
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (/^https?:/i.test(url)) {
      uiSend('ui:open-popup-tab', { url, disposition })
    } else if (/^(mailto|tel|sms|market|zoommtg|slack|spotify|magnet):/i.test(url)) {
      shell.openExternal(url).catch(() => {})
    }
    return { action: 'deny' }
  })

  wc.on('before-input-event', (event, input) => handleGuestInput(wc, event, input))

  wc.on('did-navigate', () => { pushNavState(wc); applyBounds() })
  wc.on('did-navigate-in-page', () => pushNavState(wc))
  wc.on('dom-ready', () => {
    const tabId = findTabId(wc)
    if (tabId) uiSend('tab:dom-ready', { tabId })
  })
  wc.on('page-title-updated', (_e, title) => {
    const tabId = findTabId(wc)
    if (tabId) uiSend('tab:title', { tabId, title: title || 'New Tab' })
  })
  wc.on('page-favicon-updated', (_e, favicons) => {
    const tabId = findTabId(wc)
    const f = favicons && favicons[0]
    if (tabId && f && /^https?:/i.test(f)) uiSend('tab:favicon', { tabId, favicon: f })
  })
  wc.on('did-start-loading', () => {
    const tabId = findTabId(wc)
    if (tabId) uiSend('tab:loading', { tabId, loading: true })
  })
  wc.on('did-stop-loading', () => {
    const tabId = findTabId(wc)
    if (tabId) uiSend('tab:loading', { tabId, loading: false })
  })

  wc.on('enter-html-full-screen', () => {
    const tabId = findTabId(wc)
    if (!tabId) return
    fullscreenTabId = tabId
    uiSend('ui:fullscreen', { on: true })
    applyBounds()
  })
  wc.on('leave-html-full-screen', () => {
    fullscreenTabId = null
    uiSend('ui:fullscreen', { on: false })
    applyBounds()
  })

  wc.on('render-process-gone', (_e, details) => {
    const tabId = findTabId(wc)
    if (!tabId) return
    // hide the dead guest view so the UI's crash overlay is visible
    const g = guestViews.get(tabId)
    if (g) g.view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    uiSend('tab:crashed', { tabId, reason: details && details.reason })
  })

  wc.on('destroyed', () => {
    const tabId = findTabId(wc)
    if (tabId && guestByTab.get(tabId) === wc) guestByTab.delete(tabId)
  })
}

function pushNavState (wc) {
  const tabId = findTabId(wc)
  if (!tabId) return
  uiSend('tab:nav-state', {
    tabId,
    url: wc.getURL(),
    canBack: !!wc.canGoBack(),
    canFwd: !!wc.canGoForward()
  })
}

// Every page load announces which tab it belongs to (see guest-preload.js).
ipcMain.on('guest:hello', (event, info) => {
  const tabId = info && String(info.tabId)
  if (!tabId || !/^\d+$/.test(tabId)) return
  guestByTab.set(tabId, event.sender)
  helloCounts.set(tabId, (helloCounts.get(tabId) || 0) + 1)
})

// ---------------------------------------------------------------------------
// Tab lifecycle messages from the UI

ipcMain.on('tab:create', (_e, { tabId, goUrl }) => createGuestView(tabId, goUrl || null))

ipcMain.on('tab:activate', (_e, tabId) => {
  activeTabId = String(tabId)
  applyBounds()
})

ipcMain.on('tab:close', (_e, tabId) => destroyGuestView(tabId))

ipcMain.on('tab:wake', (_e, { tabId, goUrl }) => createGuestView(tabId, goUrl || null))

// Navigate a live tab's guest.
ipcMain.on('tab:navigate', (_e, { tabId, url }) => {
  const g = guestViews.get(String(tabId))
  if (!g || !url) return
  // Only web-safe schemes are loaded into guests.
  if (!/^(https?|file|data|about|blob):/i.test(String(url))) return
  g.wc.loadURL(String(url))
})

// UI asks for a screenshot before it drops a tab's renderer process.
ipcMain.on('tab:sleep-request', async (_e, tabId) => {
  const id = String(tabId)
  const g = guestViews.get(id)
  let shot = null
  if (g && id === activeTabId) {
    try {
      const img = await g.wc.capturePage()
      if (img && !img.isEmpty()) {
        const small = img.resize({ width: 640 })
        shot = 'data:image/jpeg;base64,' + small.toJPEG(55).toString('base64')
      }
    } catch (_) { /* screenshot is best-effort */ }
  }
  destroyGuestView(id) // releases the guest's renderer process
  uiSend('tab:sleep-data', { tabId: id, shot })
})

// The UI page reports where the content area is (DIP, window coords).
ipcMain.on('ui:content-rect', (_e, rect) => {
  if (!rect || typeof rect.x !== 'number' || typeof rect.width !== 'number') return
  contentRect = rect
  applyBounds()
})

// ---------------------------------------------------------------------------
// Bookmarks, stats, new-tab page, external links, context menus

function broadcastBookmarks (list) { uiSend('bookmarks:changed', list) }

ipcMain.handle('bookmarks:list', () => bookmarks.getList())
ipcMain.handle('bookmarks:toggle', (_e, bm) => {
  const res = bookmarks.toggle(bm)
  broadcastBookmarks(res.list)
  return res
})
ipcMain.handle('bookmarks:remove', (_e, url) => {
  const list = bookmarks.remove(url)
  broadcastBookmarks(list)
  return list
})

ipcMain.handle('adblock:stats', () => ({ blocked: getBlockedCount(), listSize: getListSize() }))

ipcMain.handle('ntp:data', () => ({ bookmarks: bookmarks.getList(), engine: ENGINE }))

ipcMain.on('ntp:navigate', (_e, input) => {
  const url = parseAddressBarInput(input, ENGINE.url)
  if (url) uiSend('ui:action', { a: 'navigate', url })
})

ipcMain.on('ntp:open', (_e, url) => {
  if (/^https?:/i.test(String(url))) uiSend('ui:action', { a: 'navigate', url: String(url) })
})

ipcMain.on('shell:open-external', (_e, url) => {
  if (/^(https?|mailto|tel):/i.test(String(url))) shell.openExternal(String(url)).catch(() => {})
})

ipcMain.on('context-menu', (_e, { kind, data }) => {
  if (!uiWin) return
  let template = []
  if (kind === 'tab') {
    template = [
      { label: 'Sleep tab (free memory)', click: () => uiSend('context-menu:action', { kind, action: 'sleep', data }) },
      { type: 'separator' },
      { label: 'Close tab', click: () => uiSend('context-menu:action', { kind, action: 'close', data }) },
      { label: 'Close other tabs', click: () => uiSend('context-menu:action', { kind, action: 'close-others', data }) }
    ]
  } else if (kind === 'bookmark') {
    template = [
      { label: 'Open in new tab', click: () => uiSend('context-menu:action', { kind, action: 'open-new-tab', data }) },
      { type: 'separator' },
      { label: 'Remove bookmark', click: () => uiSend('context-menu:action', { kind, action: 'remove', data }) }
    ]
  }
  Menu.buildFromTemplate(template).popup({ window: uiWin })
})

// ---------------------------------------------------------------------------
// Downloads

function notify (title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body, silent: true }).show()
  } catch (_) { /* notifications are best-effort */ }
}

function wireDownloads (ses) {
  ses.on('will-download', async (_event, item) => {
    const name = item.getFilename() || 'download'
    const { canceled, filePath } = await dialog.showSaveDialog(uiWin, {
      title: 'Save download — Bubble',
      defaultPath: path.join(app.getPath('downloads'), name)
    })
    if (canceled || !filePath) {
      item.cancel()
      uiSend('download:state', { state: 'cancelled', name })
      return
    }
    item.setSavePath(filePath)
    uiSend('download:state', { state: 'started', name })
    item.once('done', (_e, state) => {
      const ok = state === 'completed'
      uiSend('download:state', { state: ok ? 'completed' : 'failed', name })
      notify(ok ? 'Download complete — Bubble' : 'Download failed — Bubble', name)
    })
  })
}

// ---------------------------------------------------------------------------
// Smoke test harness (scripts/smoke.js; inert in normal use)

function smokePass (name, detail) { console.log('SMOKE_PASS ' + name + (detail ? ' — ' + detail : '')) }
function smokeFail (name, detail) { console.log('SMOKE_FAIL ' + name + (detail ? ' — ' + detail : '')) }

function smokeUnits () {
  const tpl = ENGINE.url
  const cases = [
    ['example.com', 'https://example.com'],
    ['example.com:8080/x', 'https://example.com:8080/x'],
    ['localhost:3000', 'http://localhost:3000'],
    ['hello world', tpl + encodeURIComponent('hello world')],
    ['file:///tmp/x.html', 'file:///tmp/x.html'],
    ['notanaddress', tpl + encodeURIComponent('notanaddress')]
  ]
  for (const [input, expected] of cases) {
    const got = parseAddressBarInput(input, tpl)
    if (got === expected) smokePass('parse ' + input)
    else smokeFail('parse ' + input, 'got ' + got + ' expected ' + expected)
  }
  const hosts = [
    ['ad.doubleclick.net', true],
    ['doubleclick.net', true],
    ['sub.adsrvr.org', true],
    ['google.com', false],
    ['nodoubleclick.net', false]
  ]
  for (const [h, expected] of hosts) {
    const got = isBlockedHost(h)
    if (got === expected) smokePass('adblock ' + h)
    else smokeFail('adblock ' + h, 'got ' + got)
  }
  // bookmarks store round-trip
  const before = bookmarks.getList().length
  const r1 = bookmarks.toggle({ url: 'https://smoke.test/x', title: 'Smoke' })
  const r2 = bookmarks.getList()
  const r3 = bookmarks.toggle({ url: 'https://smoke.test/x', title: 'Smoke' })
  if (r1.added && r2.length === before + 1 && !r3.added && r3.list.length === before) smokePass('bookmarks round-trip')
  else smokeFail('bookmarks round-trip')
}

ipcMain.on('smoke:ui-ready', () => {
  smokePass('ui-ready')
  const t1 = guestByTab.get('1')
  if (t1 && !t1.isDestroyed()) smokePass('guest-hello-mapped', 'tab 1 -> wc ' + t1.id)
  else smokeFail('guest-hello-mapped')
  const c = helloCounts.get('1') || 0
  if (c >= 1) smokePass('hello-count', String(c))
  else smokeFail('hello-count', String(c))
  uiSend('ui:action', { a: 'smoke-run' }) // UI runs the tab lifecycle phase
})

ipcMain.on('smoke:phase4', (_e, result) => {
  if (result && result.ok) smokePass('ui-phase4', (result.detail || '').trim())
  else smokeFail('ui-phase4', JSON.stringify(result && result.errors))
  const c2 = helloCounts.get('1') || 0
  if (c2 >= 2) smokePass('hello-after-navigate', String(c2))
  else smokeFail('hello-after-navigate', String(c2))
  const g = activeGuest()
  if (g) {
    try { g.setZoomLevel(1); smokePass('main-zoom', 'level ' + g.getZoomLevel()) } catch (err) { smokeFail('main-zoom', String(err)) }
  } else smokeFail('main-zoom', 'no active guest')
  const rect = contentRect
  if (rect.width > 400 && rect.height > 300) smokePass('content-rect', JSON.stringify(rect))
  else smokeFail('content-rect', JSON.stringify(rect))
  console.log('SMOKE_OK')
  setTimeout(() => app.exit(0), 150)
})

// ---------------------------------------------------------------------------
// Boot

async function boot () {
  app.on('second-instance', () => {
    if (uiWin) { if (uiWin.isMinimized()) uiWin.restore(); uiWin.focus() }
  })

  if (IS_SMOKE) {
    process.on('uncaughtException', (err) => {
      console.error('SMOKE_FAIL uncaught —', err && err.stack)
      app.exit(1)
    })
    process.on('unhandledRejection', (err) => {
      console.error('SMOKE_FAIL unhandled-rejection —', err && (err.stack || err))
      app.exit(1)
    })
    setTimeout(() => { console.error('SMOKE_FAIL timeout'); app.exit(1) }, 90000)
    // Surface renderer console errors (the UI page runs headless in CI).
    app.on('web-contents-created', (_e, wc) => {
      wc.on('console-message', (_ev, level, message) => {
        if (level >= 2) console.log('SMOKE_FAIL renderer-console —', message)
      })
    })
    smokeUnits()
  }

  await app.whenReady()

  // Widevine CDM (castlabs "Electron for Content Security" builds expose the
  // components API; stock Electron does not — everything else is identical).
  if (!DIAG && typeof components !== 'undefined' && components && typeof components.whenReady === 'function') {
    try {
      await components.whenReady()
      console.log('[bubble] Widevine components:', JSON.stringify(components.status()))
    } catch (err) {
      console.error('[bubble] Widevine components failed to initialize:', err && err.message)
    }
  }

  const ses = session.fromPartition(config.PARTITION)
  applyAdBlock(ses)
  wireDownloads(ses)

  createWindow()
}
