// Preload for the browser UI page (src/ui/index.html). Exposes exactly the
// APIs the UI needs — no Node, no raw IPC for web content.
'use strict'

const { contextBridge, ipcRenderer } = require('electron')
const config = require('../config')
const { parseAddressBarInput } = require('../shared/parse-url')

const ENGINE = config.SEARCH_ENGINES[config.SEARCH_ENGINE] || { name: 'Google', url: 'https://www.google.com/search?q=' }

contextBridge.exposeInMainWorld('Bubble', {
  config: {
    appName: config.APP_NAME,
    partition: config.PARTITION,
    sleepMinutes: config.SLEEP_MINUTES,
    searchEngine: ENGINE.name,
    searchEngineKey: config.SEARCH_ENGINE,
    searchEngines: config.SEARCH_ENGINES,
    newtabUrl: config.NEWTAB_URL,
    smokePageUrl: config.SMOKE_PAGE_URL,
    smoke: process.env.BUBBLE_SMOKE === '1'
  },

  // Parse address-bar input into a URL (null when empty).
  parseInput: (t) => parseAddressBarInput(t, ENGINE.url),

  // Guest-controlling actions handled by the main process:
  // back | forward | reload | stop | zoom-in | zoom-out | zoom-reset | open-downloads
  guestAction: (a) => ipcRenderer.send('ui:action', a),

  // Open a non-http URL the page requested (mailto:, tel:, …) via the OS.
  openExternal: (url) => ipcRenderer.send('shell:open-external', String(url)),

  // Tab lifecycle. The main process owns one WebContentsView per tab.
  tabCreate: (tabId, goUrl) => ipcRenderer.send('tab:create', { tabId: String(tabId), goUrl: goUrl || null }),
  tabActivate: (tabId) => ipcRenderer.send('tab:activate', String(tabId)),
  tabClose: (tabId) => ipcRenderer.send('tab:close', String(tabId)),
  tabWake: (tabId, goUrl) => ipcRenderer.send('tab:wake', { tabId: String(tabId), goUrl: goUrl || null }),
  tabSleepRequest: (tabId) => ipcRenderer.send('tab:sleep-request', String(tabId)),
  tabNavigate: (tabId, url) => ipcRenderer.send('tab:navigate', { tabId: String(tabId), url: String(url) }),
  // Report where the content area is inside the window (DIP coordinates);
  // the main process positions the guest views accordingly.
  uiContentRect: (rect) => ipcRenderer.send('ui:content-rect', rect),

  // Bookmarks / stats.
  bookmarksList: () => ipcRenderer.invoke('bookmarks:list'),
  bookmarkToggle: (bm) => ipcRenderer.invoke('bookmarks:toggle', bm),
  bookmarkRemove: (url) => ipcRenderer.invoke('bookmarks:remove', String(url || '')),
  adblockStats: () => ipcRenderer.invoke('adblock:stats'),

  // Right-click menus (tab / bookmark), rendered by the main process.
  contextMenu: (kind, data) => ipcRenderer.send('context-menu', { kind, data }),

  // --- events from the main process ---
  // 'ui:action' — window-level actions triggered while a page had focus:
  //   {a:'new-tab'|'close-tab'|'focus-address'|'next-tab'|'prev-tab'|
  //    'tab-index', index}|{a:'open-popup', url, disposition}|{a:'navigate', url}
  onAction: (cb) => { const h = (_e, a) => cb(a); ipcRenderer.on('ui:action', h) },
  onOpenPopup: (cb) => { const h = (_e, u) => cb(u); ipcRenderer.on('ui:open-popup-tab', h) },
  onDownloadState: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('download:state', h) },
  onBookmarksChanged: (cb) => { const h = (_e, l) => cb(l); ipcRenderer.on('bookmarks:changed', h) },
  onFullscreen: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('ui:fullscreen', h) },
  onTabCrashed: (cb) => { const h = (_e, t) => cb(t); ipcRenderer.on('tab:crashed', h) },
  onTabNavState: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('tab:nav-state', h) },
  onTabDomReady: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('tab:dom-ready', h) },
  onTabTitle: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('tab:title', h) },
  onTabFavicon: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('tab:favicon', h) },
  onTabLoading: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('tab:loading', h) },
  onTabSleepData: (cb) => { const h = (_e, d) => cb(d); ipcRenderer.on('tab:sleep-data', h) },
  onContextMenuAction: (cb) => { const h = (_e, a) => cb(a); ipcRenderer.on('context-menu:action', h) },

  // Smoke test hooks (see scripts/smoke.js — inert in normal use).
  smokeReady: () => ipcRenderer.send('smoke:ui-ready'),
  smokePhase4: (result) => ipcRenderer.send('smoke:phase4', result)
})
