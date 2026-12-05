// Bubble — browser UI logic (runs in the UI renderer, contextIsolation on).
// Owns the tab strip, address bar and bookmarks bar. The pages themselves
// live in WebContentsView guests owned by the main process (Electron 45's
// <webview> element exposes no scriptable methods and does not sync guest
// height), so every guest-level action goes through Bubble.guestAction() and
// every per-tab event arrives from the main process.
'use strict';

(() => {
  const B = window.Bubble
  const cfg = B.config

  const NTP_SENTINEL = 'bubble://newtab'

  const $ = (id) => document.getElementById(id)
  const els = {
    app: $('app'),
    tabs: $('tabs'),
    newtabBtn: $('newtab-btn'),
    back: $('back-btn'),
    fwd: $('fwd-btn'),
    reload: $('reload-btn'),
    home: $('home-btn'),
    urlform: $('urlform'),
    urlbar: $('urlbar'),
    urlIcon: $('url-icon'),
    progress: $('progress'),
    star: $('star-btn'),
    shield: $('shield'),
    shieldCount: $('shield-count'),
    downloads: $('downloads-btn'),
    bookmarks: $('bookmarks'),
    chips: $('bookmark-chips'),
    content: $('content')
  }

  const state = {
    tabs: new Map(), // tabId -> tab object
    order: [],       // tabIds in strip order
    activeId: null,
    seq: 0,
    bookmarks: []
  }

  // ------------------------------------------------------------------ utils

  function tab (id) { return state.tabs.get(String(id)) }
  function activeTab () { return state.activeId ? tab(state.activeId) : null }

  function isNtpUrl (url) {
    return url === NTP_SENTINEL || (typeof url === 'string' && url.startsWith(cfg.newtabUrl))
  }

  function displayUrl (url) {
    if (!url || isNtpUrl(url)) return ''
    return url
  }

  // Wait for the next tab:dom-ready push for a tab (smoke test + wake).
  const domReadyWaiters = new Map() // tabId -> resolve

  function waitTabDomReady (tabId, timeoutMs) {
    const id = String(tabId)
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => {
        domReadyWaiters.delete(id)
        reject(new Error('timeout waiting for dom-ready (tab ' + id + ')'))
      }, timeoutMs || 20000)
      domReadyWaiters.set(id, () => { clearTimeout(to); domReadyWaiters.delete(id); resolve() })
    })
  }

  function flashDownloads () {
    els.downloads.classList.remove('flash')
    void els.downloads.offsetWidth // restart CSS animation
    els.downloads.classList.add('flash')
  }

  // ---------------------------------------------------------------- tabs

  function faviconInner (t) {
    if (t.favicon && /^https?:/.test(t.favicon)) {
      const img = document.createElement('img')
      img.src = t.favicon
      img.addEventListener('error', () => { img.remove() })
      return img
    }
    let host = ''
    try { host = t.url && !isNtpUrl(t.url) ? new URL(t.url).hostname : '' } catch (_) { host = '' }
    const span = document.createElement('span')
    span.textContent = host ? host[0].toUpperCase() : '•'
    return span
  }

  function renderTabMeta (t) {
    if (!t || !t.el) return
    const fav = t.el.querySelector('.tab-favicon')
    if (fav) {
      fav.textContent = ''
      fav.appendChild(faviconInner(t))
    }
    const title = t.el.querySelector('.tab-title')
    if (title) title.textContent = t.sleeping ? 'Sleeping — ' + (t.title || 'New Tab') : (t.title || 'New Tab')
    t.el.classList.toggle('loading', !!t.loading && !t.sleeping)
    t.el.classList.toggle('sleeping', !!t.sleeping)
  }

  function createTab ({ url = null, activate = true } = {}) {
    const id = String(++state.seq)
    const t = {
      id, url: url || null, title: 'New Tab', favicon: null,
      loading: false, sleeping: false, shot: null, crashed: false,
      canBack: false, canFwd: false,
      el: null, overlay: null, crashOverlay: null,
      lastActive: Date.now()
    }
    state.tabs.set(id, t)
    state.order.push(id)

    const el = document.createElement('div')
    el.className = 'tab'
    el.dataset.tabId = id
    el.title = 'New Tab'

    const fav = document.createElement('span'); fav.className = 'tab-favicon'
    const title = document.createElement('span'); title.className = 'tab-title'; title.textContent = 'New Tab'
    const close = document.createElement('button')
    close.className = 'tab-close'; close.title = 'Close tab'
    close.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>'

    el.appendChild(fav); el.appendChild(title); el.appendChild(close)
    els.tabs.appendChild(el)
    t.el = el

    el.addEventListener('click', (e) => {
      if (e.target === close || close.contains(e.target)) { closeTab(id); return }
      activateTab(id)
    })
    el.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(id) })
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      B.contextMenu('tab', { tabId: id, sleeping: t.sleeping })
    })

    B.tabCreate(id, url) // main process creates the guest view
    if (activate) activateTab(id)
    else renderTabMeta(t)
    return t
  }

  function closeTab (id) {
    const t = tab(id)
    if (!t) return
    if (t.overlay) t.overlay.remove()
    if (t.crashOverlay) t.crashOverlay.remove()
    if (t.el) t.el.remove()
    state.tabs.delete(id)
    state.order = state.order.filter((x) => x !== id)
    B.tabClose(id)
    if (state.activeId === id) {
      state.activeId = null
      const idx = state.order.length - 1
      if (idx >= 0) activateTab(state.order[idx])
    }
    if (state.tabs.size === 0) window.close() // last tab closes the window, like Chrome
  }

  function closeOthers (id) {
    for (const other of [...state.order]) {
      if (other !== id) closeTab(other)
    }
  }

  function activateTab (id) {
    const t = tab(id)
    if (!t) return
    state.activeId = id
    t.lastActive = Date.now()
    for (const other of state.tabs.values()) {
      const active = other.id === id
      if (other.el) other.el.classList.toggle('active', active)
      if (other.overlay) other.overlay.classList.toggle('active', active)
      if (other.crashOverlay) other.crashOverlay.classList.toggle('active', active)
    }
    B.tabActivate(id)
    syncUrlbar(t)
    updateNavButtons(t)
    updateStar()
    syncProgress()
  }

  function cycleTab (dir) {
    if (!state.order.length) return
    const idx = state.order.indexOf(state.activeId)
    const next = idx < 0 ? 0 : (idx + dir + state.order.length) % state.order.length
    activateTab(state.order[next])
  }

  function jumpTab (index) {
    if (index === 9) return activateTab(state.order[state.order.length - 1])
    return activateTab(state.order[index - 1])
  }

  // ------------------------------------------------- navigation & address bar

  function loadNtp (t) {
    t.url = null
    B.tabNavigate(t.id, cfg.newtabUrl + '?tab=' + t.id)
    syncUrlbar(t); updateNavButtons(t); updateStar()
  }

  function navigateTab (t, input) {
    if (!t) return
    const url = B.parseInput(input)
    if (!url) return
    if (url === NTP_SENTINEL || isNtpUrl(url)) return loadNtp(t)
    if (t.sleeping) { t.url = url; wakeTab(t.id); return }
    if (t.url === url) { B.guestAction({ a: 'reload' }); return }
    t.url = url
    B.tabNavigate(t.id, url) // main: webContents.loadURL()
    t.loading = true
    renderTabMeta(t)
    syncUrlbar(t); syncProgress()
  }

  function syncUrlbar (t) {
    const val = displayUrl(t.url)
    if (document.activeElement !== els.urlbar) els.urlbar.value = val
    const secure = typeof t.url === 'string' && t.url.startsWith('https://')
    els.urlIcon.classList.toggle('secure', secure)
    els.urlIcon.title = secure ? 'HTTPS connection' : 'This page is not secured with HTTPS'
  }

  function updateNavButtons (t) {
    els.back.disabled = !t || !t.canBack
    els.fwd.disabled = !t || !t.canFwd
  }

  function syncProgress () {
    const t = activeTab()
    els.progress.classList.toggle('active', !!(t && t.loading && !t.sleeping))
  }

  // ------------------------------------------------------------- sleeping

  function sleepTab (id) {
    const t = tab(id)
    if (!t || t.sleeping) return
    t.sleeping = true // optimistic; main confirms with a screenshot
    renderTabMeta(t)
    B.tabSleepRequest(id)
  }

  function onSleepData ({ tabId, shot }) {
    const t = tab(tabId)
    if (t && t.sleeping) {
      t.shot = shot
      t.loading = false
      buildSleepOverlay(t)
      renderTabMeta(t)
      syncProgress()
    }
  }

  function buildSleepOverlay (t) {
    if (t.overlay) t.overlay.remove()
    const ov = document.createElement('div')
    ov.className = 'slot-overlay sleep-overlay'
    if (t.shot) {
      const bg = document.createElement('div')
      bg.className = 'sleep-shot'
      bg.style.backgroundImage = "url('" + t.shot + "')"
      ov.appendChild(bg)
    }
    const card = document.createElement('div')
    card.className = 'sleep-card'
    const moon = document.createElement('div'); moon.className = 'moon'; moon.textContent = '🌙'
    const t1 = document.createElement('div'); t1.className = 't1'; t1.textContent = 'This tab is sleeping'
    const t2 = document.createElement('div'); t2.className = 't2'
    t2.innerHTML = 'Bubble freed its memory. <b>Click to resume</b> where you left off.'
    card.appendChild(moon); card.appendChild(t1); card.appendChild(t2)
    ov.appendChild(card)
    ov.addEventListener('click', () => wakeTab(t.id))
    els.content.appendChild(ov)
    t.overlay = ov
    ov.classList.toggle('active', t.id === state.activeId)
  }

  function wakeTab (id) {
    const t = tab(id)
    if (!t || !t.sleeping) return
    t.sleeping = false
    t.shot = null
    if (t.overlay) { t.overlay.remove(); t.overlay = null }
    const goUrl = t.url && !isNtpUrl(t.url) ? t.url : null
    B.tabWake(id, goUrl) // main recreates the guest view
    renderTabMeta(t)
    activateTab(id)
  }

  // -------------------------------------------------------------- bookmarks

  async function loadBookmarks () {
    state.bookmarks = await B.bookmarksList()
    renderBookmarks()
  }

  function renderBookmarks () {
    els.chips.textContent = ''
    els.bookmarks.classList.toggle('hidden', state.bookmarks.length === 0)
    for (const bm of state.bookmarks) {
      const chip = document.createElement('button')
      chip.className = 'chip'
      chip.title = bm.title || bm.url
      const fav = document.createElement('span'); fav.className = 'chip-favicon'
      if (bm.favicon) {
        const img = document.createElement('img')
        img.src = bm.favicon
        img.addEventListener('error', () => {
          fav.textContent = (bm.title || bm.url)[0] ? (bm.title || bm.url)[0].toUpperCase() : '•'
        })
        fav.appendChild(img)
      } else {
        fav.textContent = (bm.title || bm.url)[0] ? (bm.title || bm.url)[0].toUpperCase() : '•'
      }
      const label = document.createElement('span')
      label.textContent = bm.title || bm.url
      chip.appendChild(fav); chip.appendChild(label)
      chip.addEventListener('click', () => navigateTab(activeTab(), bm.url))
      chip.addEventListener('auxclick', (e) => { if (e.button === 1) createTab({ url: bm.url }) })
      chip.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        B.contextMenu('bookmark', { url: bm.url })
      })
      els.chips.appendChild(chip)
    }
    scheduleContentRect() // showing/hiding the bar moves the content area
  }

  async function toggleBookmarkActive () {
    const t = activeTab()
    if (!t || !t.url || isNtpUrl(t.url)) return
    const res = await B.bookmarkToggle({ url: t.url, title: t.title, favicon: t.favicon })
    state.bookmarks = res.list
    renderBookmarks()
    updateStar()
  }

  function updateStar () {
    const t = activeTab()
    const marked = !!(t && t.url && state.bookmarks.some((b) => b.url === t.url))
    els.star.classList.toggle('active', marked)
  }

  // -------------------------------------------------------------- crashes

  function removeCrashOverlay (t) {
    if (t.crashOverlay) { t.crashOverlay.remove(); t.crashOverlay = null }
  }

  function onTabCrashed ({ tabId }) {
    const t = tab(tabId)
    if (!t) return
    t.crashed = true
    removeCrashOverlay(t)
    const ov = document.createElement('div')
    ov.className = 'slot-overlay crash-overlay'
    const t1 = document.createElement('div'); t1.className = 't1'; t1.textContent = 'This tab crashed'
    const t2 = document.createElement('div'); t2.textContent = 'The page’s renderer stopped unexpectedly.'
    const btn = document.createElement('button'); btn.className = 'crash-reload'; btn.textContent = 'Reload tab'
    btn.addEventListener('click', () => {
      removeCrashOverlay(t)
      t.crashed = false
      t.loading = true
      renderTabMeta(t)
      B.guestAction({ a: 'reload' })
    })
    ov.appendChild(t1); ov.appendChild(t2); ov.appendChild(btn)
    els.content.appendChild(ov)
    t.crashOverlay = ov
    ov.classList.toggle('active', t.id === state.activeId)
  }

  // ------------------------------------------------------- content geometry

  // The main process positions guest views using this rect (window coords).
  function sendContentRect () {
    const r = els.content.getBoundingClientRect()
    const cs = getComputedStyle(els.content)
    // guest views must fit inside the padding box of #content
    B.uiContentRect({
      x: r.x + parseFloat(cs.paddingLeft || 0),
      y: r.y + parseFloat(cs.paddingTop || 0),
      width: r.width - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0),
      height: r.height - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0)
    })
  }

  let rectTimer = null
  function scheduleContentRect () {
    if (rectTimer) cancelAnimationFrame(rectTimer)
    rectTimer = requestAnimationFrame(() => { rectTimer = null; sendContentRect() })
  }

  // ------------------------------------------------------------ dispatcher

  function dispatchAction (a) {
    if (!a || !a.a) return
    switch (a.a) {
      case 'new-tab': createTab(); break
      case 'close-tab': if (state.activeId) closeTab(state.activeId); break
      case 'focus-address': els.urlbar.focus(); els.urlbar.select(); break
      case 'next-tab': cycleTab(1); break
      case 'prev-tab': cycleTab(-1); break
      case 'tab-index': jumpTab(a.index); break
      case 'bookmark': toggleBookmarkActive(); break
      case 'navigate': navigateTab(activeTab(), a.url); break
      case 'smoke-run': smokePhase4(); break
      default: break
    }
  }

  // ---------------------------------------------------------------- keyboard

  function onKeyDown (e) {
    const ctrl = e.ctrlKey || e.metaKey
    const key = e.key

    if (key === 'Escape' && e.target === els.urlbar) {
      const t = activeTab()
      els.urlbar.value = displayUrl(t && t.url)
      els.urlbar.blur()
      e.preventDefault()
      return
    }

    let guestAction = null
    let uiAction = null

    if (ctrl && (key === 't' || key === 'T') && !e.shiftKey) uiAction = { a: 'new-tab' }
    else if (ctrl && (key === 'w' || key === 'W') && !e.shiftKey) uiAction = { a: 'close-tab' }
    else if (ctrl && (key === 'l' || key === 'L') && !e.shiftKey) uiAction = { a: 'focus-address' }
    else if (e.altKey && (key === 'd' || key === 'D')) uiAction = { a: 'focus-address' }
    else if (key === 'F6' && !ctrl) uiAction = { a: 'focus-address' }
    else if (ctrl && key === 'Tab') uiAction = { a: e.shiftKey ? 'prev-tab' : 'next-tab' }
    else if (ctrl && /^[1-9]$/.test(key)) uiAction = { a: 'tab-index', index: parseInt(key, 10) }
    else if (ctrl && (key === 'd' || key === 'D') && !e.shiftKey) uiAction = { a: 'bookmark' }
    else if (ctrl && (key === 'r' || key === 'R')) guestAction = { a: 'reload' }
    else if (key === 'F5') guestAction = { a: 'reload' }
    else if (e.altKey && key === 'ArrowLeft') guestAction = { a: 'back' }
    else if (e.altKey && key === 'ArrowRight') guestAction = { a: 'forward' }
    else if (ctrl && (key === '=' || key === '+')) guestAction = { a: 'zoom-in' }
    else if (ctrl && (key === '-' || key === '_')) guestAction = { a: 'zoom-out' }
    else if (ctrl && key === '0') guestAction = { a: 'zoom-reset' }

    if (!guestAction && !uiAction) return
    e.preventDefault()
    if (uiAction) dispatchAction(uiAction)
    if (guestAction) B.guestAction(guestAction)
  }

  // ------------------------------------------------------------------ smoke

  async function smokePhase4 () {
    const errors = []
    const step = async (name, fn) => {
      try { return await fn() } catch (err) { errors.push(name + ': ' + ((err && err.message) || String(err))); return null }
    }

    // 1) second tab loading the local smoke test page (go-hop through the
    //    new-tab page; data: URLs are not allowed as top-frame redirects)
    const t2 = await step('create-tab2', async () => {
      const t = createTab({ url: cfg.smokePageUrl, activate: true })
      await waitTabDomReady(t.id, 20000)
      return t
    })

    // 2) sleep it: main captures a screenshot, destroys the guest view
    await step('sleep-tab2', () => new Promise((resolve, reject) => {
      if (!t2) return reject(new Error('no tab2'))
      const to = setTimeout(() => reject(new Error('sleep-data timeout')), 10000)
      const iv = setInterval(() => {
        const t = tab(t2.id)
        if (t && t.sleeping && t.overlay) { clearInterval(iv); clearTimeout(to); resolve() }
      }, 60)
      setTimeout(() => clearInterval(iv), 10000)
      sleepTab(t2.id)
    }))

    // 3) wake it: a fresh guest view loads the previous URL again
    await step('wake-tab2', async () => {
      if (!t2 || !t2.sleeping) throw new Error('tab not asleep')
      wakeTab(t2.id)
      await waitTabDomReady(t2.id, 20000)
      const t = tab(t2.id)
      if (!t || t.sleeping) throw new Error('still sleeping')
      if (!(t.url || '').includes('smoke-test-page')) throw new Error('url not restored: ' + (t.url || 'null'))
    })

    // 4) navigate tab 1 through the address bar flow
    await step('navigate-tab1', async () => {
      const t1 = tab('1')
      if (!t1) throw new Error('no tab1')
      activateTab('1')
      els.urlbar.value = cfg.smokePageUrl
      els.urlform.dispatchEvent(new Event('submit', { cancelable: true }))
      await waitTabDomReady('1', 20000)
      if (!(t1.url || '').includes('smoke-test-page')) throw new Error('url not applied: ' + t1.url)
    })

    // 5) close tab 2
    await step('close-tab2', () => {
      if (t2) closeTab(t2.id)
      if (tab(t2 ? t2.id : 'x')) throw new Error('tab2 still present')
    })

    B.smokePhase4({ ok: errors.length === 0, errors, detail: 'tab lifecycle (create/sleep/wake/navigate/close)' })
  }

  // ------------------------------------------------------------------- init

  function wire () {
    els.newtabBtn.addEventListener('click', () => createTab())
    els.back.addEventListener('click', () => B.guestAction({ a: 'back' }))
    els.fwd.addEventListener('click', () => B.guestAction({ a: 'forward' }))
    els.reload.addEventListener('click', () => B.guestAction({ a: 'reload' }))
    els.home.addEventListener('click', () => navigateTab(activeTab(), NTP_SENTINEL))
    els.star.addEventListener('click', toggleBookmarkActive)
    els.downloads.addEventListener('click', () => B.guestAction({ a: 'open-downloads' }))

    els.urlform.addEventListener('submit', (e) => {
      e.preventDefault()
      navigateTab(activeTab(), els.urlbar.value)
      els.urlbar.blur()
    })

    document.addEventListener('keydown', onKeyDown, true)

    // events from the main process
    B.onAction(dispatchAction)
    B.onOpenPopup(({ url, disposition }) => createTab({ url, activate: disposition !== 'background-tab' }))
    B.onDownloadState((s) => {
      if (s.state === 'started' || s.state === 'completed') flashDownloads()
    })
    B.onBookmarksChanged((list) => { state.bookmarks = list; renderBookmarks(); updateStar() })
    B.onFullscreen(({ on }) => { els.app.classList.toggle('tab-fullscreen', !!on); scheduleContentRect() })
    B.onTabCrashed(onTabCrashed)
    B.onTabNavState((s) => {
      const t = tab(s.tabId)
      if (!t) return
      t.url = s.url
      t.canBack = s.canBack
      t.canFwd = s.canFwd
      if (t.id === state.activeId) { syncUrlbar(t); updateNavButtons(t); updateStar() }
    })
    B.onTabDomReady(({ tabId }) => {
      const t = tab(tabId)
      if (t) { t.loading = false; renderTabMeta(t); syncProgress() }
      const waiter = domReadyWaiters.get(String(tabId))
      if (waiter) waiter()
    })
    B.onTabTitle(({ tabId, title }) => {
      const t = tab(tabId)
      if (!t) return
      t.title = title
      renderTabMeta(t)
      if (t.el) t.el.title = title
    })
    B.onTabFavicon(({ tabId, favicon }) => {
      const t = tab(tabId)
      if (!t) return
      t.favicon = favicon
      renderTabMeta(t)
    })
    B.onTabLoading(({ tabId, loading }) => {
      const t = tab(tabId)
      if (!t) return
      t.loading = loading
      renderTabMeta(t)
      syncProgress()
    })
    B.onTabSleepData(onSleepData)
    B.onContextMenuAction(({ kind, action, data }) => {
      if (kind === 'tab') {
        if (action === 'sleep') sleepTab(data.tabId)
        else if (action === 'close') closeTab(data.tabId)
        else if (action === 'close-others') closeOthers(data.tabId)
      } else if (kind === 'bookmark') {
        if (action === 'open-new-tab') createTab({ url: data.url })
        else if (action === 'remove') B.bookmarkRemove(data.url)
      }
    })

    // tracker-block badge
    const updateShield = async () => {
      try {
        const stats = await B.adblockStats()
        els.shieldCount.textContent = String(stats.blocked)
        els.shield.title = 'Bubble blocked ' + stats.blocked + ' tracker/ad requests (list: ' + stats.listSize + ' hosts)'
      } catch (_) { /* ignore */ }
    }
    setInterval(updateShield, 5000)

    // guest view geometry follows the content area
    window.addEventListener('resize', scheduleContentRect)
    scheduleContentRect()

    // background tab sleeping
    setInterval(() => {
      if (!cfg.sleepMinutes) return
      const cutoff = Date.now() - cfg.sleepMinutes * 60000
      for (const t of state.tabs.values()) {
        if (!t.sleeping && t.id !== state.activeId && t.lastActive < cutoff) sleepTab(t.id)
      }
    }, 15000)
  }

  window.addEventListener('DOMContentLoaded', async () => {
    wire()
    createTab()
    loadBookmarks().catch(() => {})
    updateStar()
    sendContentRect()

    if (cfg.smoke) {
      await waitTabDomReady('1', 20000).catch(async () => {
        B.smokePhase4({ ok: false, errors: ['ui-ready: dom-ready timeout'] })
        throw new Error('smoke aborted')
      })
      await new Promise((r) => setTimeout(r, 700))
      B.smokeReady()
    }
  })
})()
