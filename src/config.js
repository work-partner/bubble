// Bubble — central configuration.
// This file is shared between the main process and the preloads (it is also
// copied into the renderer as plain data). Keep it free of runtime state.
'use strict'

const path = require('path')
const { pathToFileURL } = require('url')

const APP_NAME = 'Bubble'

const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=' }
}

module.exports = {
  APP_NAME,

  // Search engine used by the address bar and the new-tab page.
  // Keys: google | duckduckgo | bing | brave
  SEARCH_ENGINE: 'google',
  SEARCH_ENGINES,

  // Session partition used by all guest tabs.
  // "persist:" means cookies / cache / logins survive a browser restart.
  PARTITION: 'persist:bubble',

  // Background tabs that have not been used for this many minutes are put to
  // sleep: their renderer process is released and the tab is reloaded on
  // demand. Set to 0 to disable tab sleeping.
  SLEEP_MINUTES: 10,

  // Chromium's spell checker downloads dictionaries and keeps them in memory;
  // Bubble ships with it disabled to stay lean. Set to true to re-enable.
  SPELLCHECK: false,

  // Internal URLs and paths (resolved once, shared with the renderer).
  NEWTAB_URL: pathToFileURL(path.join(__dirname, 'ui', 'newtab.html')).href,
  // Static local page used as a navigation target by the headless smoke test.
  SMOKE_PAGE_URL: pathToFileURL(path.join(__dirname, 'ui', 'smoke-test-page.html')).href,
  GUEST_PRELOAD_URL: pathToFileURL(path.join(__dirname, 'preload', 'guest-preload.js')).href,
  GUEST_PRELOAD_PATH: path.join(__dirname, 'preload', 'guest-preload.js'),
  UI_PRELOAD_PATH: path.join(__dirname, 'preload', 'ui-preload.js'),
  ICON_PATH: path.join(__dirname, '..', 'assets', 'icon.png')
}
