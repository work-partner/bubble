// Preload injected into every guest page (every tab). Two jobs:
//
// 1. Tab identity handshake — the tab id arrives in the new-tab page's URL
//    (?tab=<id>), is persisted to window.name (which survives cross-origin
//    navigations within the same browsing context) and is reported to the
//    main process, which maps it to this guest's webContents. This is how
//    Bubble controls a specific tab's guest (back/forward/reload/zoom/
//    screenshot) even though Electron 45 webview elements expose no methods.
//
// 2. On the internal new-tab page only, a small BubbleNTP bridge is exposed.
//    Regular web pages get NOTHING — no Node, no bridge, no APIs.
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

// --- 1. tab identity ------------------------------------------------------

const TAB_NAME_RE = /^bubble-tab-(\d+)$/

function resolveTabId () {
  try {
    const fromQuery = new URLSearchParams(location.search).get('tab')
    if (fromQuery && /^\d+$/.test(fromQuery)) return fromQuery
  } catch (_) { /* ignore */ }
  const m = TAB_NAME_RE.exec(String(window.name || ''))
  return m ? m[1] : null
}

const tabId = resolveTabId()
if (tabId) {
  try { window.name = 'bubble-tab-' + tabId } catch (_) { /* ignore */ }
  ipcRenderer.send('guest:hello', { tabId, href: location.href })
}

// --- 2. new-tab-page bridge (internal page only) ---------------------------

const isNtp =
  location.protocol === 'file:' &&
  /(^|\/)newtab\.html(\?.*)?$/.test(location.pathname)

if (isNtp) {
  contextBridge.exposeInMainWorld('BubbleNTP', {
    getData: () => ipcRenderer.invoke('ntp:data'),
    // The user typed something in the new-tab search box; main parses it
    // (URL vs search) and asks the UI to load it in this tab.
    navigate: (input) => ipcRenderer.send('ntp:navigate', String(input || '')),
    openUrl: (url) => ipcRenderer.send('ntp:open', String(url || ''))
  })
}
