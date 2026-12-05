// Shared address-bar input parser (used by the main process and the renderer).
'use strict'

/**
 * Turn whatever the user typed into the address bar into a URL to load.
 *
 * - "example.com"            -> https://example.com
 * - "example.com:8080/x"    -> https://example.com:8080/x
 * - "localhost:3000"        -> http://localhost:3000
 * - "192.168.1.10/admin"    -> http://192.168.1.10/admin
 * - "hello world"           -> search with the configured engine
 * - "nonword"                -> search (no dot, not a host)
 * - anything with a scheme   -> passed through untouched (https://, file://, data:, …)
 *
 * @param {string} text raw user input
 * @param {string} searchUrlTemplate e.g. "https://duckduckgo.com/?q="
 * @returns {string|null} the URL to load, or null for empty input
 */
// Schemes accepted when typed in the address bar. Anything else that looks
// like "word:…" (e.g. "localhost:3000") is treated as a host:port instead.
const KNOWN_SCHEMES = new Set([
  'http', 'https', 'file', 'data', 'about', 'blob', 'view-source',
  'chrome', 'edge', 'devtools', 'urn', 'mailto', 'tel', 'sms',
  'ws', 'wss', 'ftp', 'ftps', 'sftp', 'ssh', 'git', 'svn', 'gopher',
  'magnet', 'intent', 'market', 'zoommtg', 'slack', 'spotify',
  'bitcoin', 'ethereum', 'ipfs', 'ipns', 'matrix', 'bubble'
])

function parseAddressBarInput (text, searchUrlTemplate) {
  const t = String(text == null ? '' : text).trim()
  if (!t) return null

  // Something that looks like scheme:… — accept known schemes and anything
  // with "//" right after the colon ("https://…", "view-source://…" style).
  const m = /^([a-z][a-z0-9+-]*):(.*)$/i.exec(t)
  if (m) {
    const scheme = m[1].toLowerCase()
    if (scheme === 'localhost') return 'http://' + t
    if (m[2].startsWith('//') || KNOWN_SCHEMES.has(scheme)) return t
    // fall through: unknown "word:…" is treated as host or search below
  }

  // Hosts that must not be upgraded to https.
  if (t.startsWith('localhost')) return 'http://' + t
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(t)) return 'http://' + t

  // No spaces and at least one dot -> treat as a hostname.
  if (!t.includes(' ') && t.includes('.')) return 'https://' + t

  // Everything else is a web search.
  return searchUrlTemplate + encodeURIComponent(t)
}

module.exports = { parseAddressBarInput }
