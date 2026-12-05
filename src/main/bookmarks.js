// Bubble bookmarks — a tiny JSON store in the user data directory.
// Kept in the main process so both the browser UI and the new-tab page can
// read/write the same list.
'use strict'

const fs = require('fs')
const path = require('path')
const { app } = require('electron')

let list = []
let loaded = false

function file () {
  return path.join(app.getPath('userData'), 'bookmarks.json')
}

function load () {
  if (loaded) return list
  loaded = true
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'))
    if (Array.isArray(parsed)) list = parsed.filter((b) => b && typeof b.url === 'string')
  } catch (_) {
    list = []
  }
  return list
}

function save () {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), JSON.stringify(list, null, 2))
  } catch (err) {
    console.error('[bubble] failed to save bookmarks:', err && err.message)
  }
}

function sanitize (bm) {
  if (!bm || typeof bm.url !== 'string' || !/^https?:/i.test(bm.url)) return null
  return {
    url: bm.url,
    title: String(bm.title || bm.url).slice(0, 200),
    favicon: (typeof bm.favicon === 'string' && /^https?:/i.test(bm.favicon)) ? bm.favicon : null,
    addedAt: Number(bm.addedAt) || Date.now()
  }
}

function getList () {
  return load().slice()
}

/** Add if missing, remove if present. Returns { list, added }. */
function toggle (bm) {
  const clean = sanitize(bm)
  if (!clean) return { list: getList(), added: false }
  load()
  const idx = list.findIndex((b) => b.url === clean.url)
  let added
  if (idx >= 0) {
    list.splice(idx, 1)
    added = false
  } else {
    list.push(clean)
    added = true
  }
  save()
  return { list: list.slice(), added }
}

function remove (url) {
  load()
  const idx = list.findIndex((b) => b.url === url)
  if (idx >= 0) {
    list.splice(idx, 1)
    save()
  }
  return list.slice()
}

module.exports = { getList, toggle, remove }
