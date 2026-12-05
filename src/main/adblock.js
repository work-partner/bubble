// Bubble's request blocker — the first half of its resource diet.
// Blocks known ad/tracker hosts at the network layer, before the request is
// even made: fewer scripts, fewer connections, less CPU, less memory.
'use strict'

const BLOCK_HOSTS = require('./adblock-list')

const hostSet = new Set(BLOCK_HOSTS)
let blockedCount = 0

/** True when `hostname` is listed, or is a subdomain of a listed host. */
function isBlockedHost (hostname) {
  if (!hostname) return false
  if (hostSet.has(hostname)) return true
  const parts = hostname.split('.')
  for (let i = 1; i < parts.length - 1; i++) {
    if (hostSet.has(parts.slice(i).join('.'))) return true
  }
  return false
}

/**
 * Install the blocker on a session. Main-frame navigations are never blocked,
 * so sites always load — only their trackers and ads are dropped.
 */
function applyAdBlock (ses) {
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (details.resourceType === 'mainFrame' || details.resourceType === 'cspReport') {
      return callback({})
    }
    let hostname = null
    try { hostname = new URL(details.url).hostname } catch (_) { /* not a parseable URL */ }
    if (hostname && isBlockedHost(hostname)) {
      blockedCount++
      return callback({ cancel: true })
    }
    callback({})
  })
}

function getBlockedCount () {
  return blockedCount
}

function getListSize () {
  return BLOCK_HOSTS.length
}

module.exports = { applyAdBlock, isBlockedHost, getBlockedCount, getListSize }
