// Bubble — static checks. Runs locally and in CI:
//   npm run check
// Verifies JS syntax, package.json, the require graph, referenced assets,
// UI file references, YAML workflows and the castlabs Widevine dependency.
'use strict'

const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
let failures = 0
let warnings = 0

function pass (name, detail) { console.log('PASS  ' + name + (detail ? '  — ' + detail : '')) }
function fail (name, detail) { console.log('FAIL  ' + name + (detail ? '  — ' + detail : '')); failures++ }
function warn (name, detail) { console.log('WARN  ' + name + (detail ? '  — ' + detail : '')); warnings++ }

function walk (dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

function rel (p) { return path.relative(ROOT, p).split(path.sep).join('/') }

// --- 1. JS syntax -----------------------------------------------------------

const jsFiles = walk(ROOT, []).filter((f) => f.endsWith('.js'))
for (const f of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
  if (res.status === 0) pass('syntax ' + rel(f))
  else fail('syntax ' + rel(f), String(res.stderr).trim().split('\n')[0])
}

// --- 2. require graph (relative requires resolve) ---------------------------

for (const f of jsFiles.filter((p) => rel(p).startsWith('src/'))) {
  const src = fs.readFileSync(f, 'utf8')
  const re = /require\((['"])(\.[^'"]+)\1\)/g
  let m
  while ((m = re.exec(src))) {
    const target = path.resolve(path.dirname(f), m[2])
    if (fs.existsSync(target + '.js') || fs.existsSync(path.join(target, 'index.js')) || fs.existsSync(target)) {
      pass('require ' + rel(f) + ' -> ' + m[2])
    } else {
      fail('require ' + rel(f) + ' -> ' + m[2], 'module not found')
    }
  }
}

// --- 3. package.json ---------------------------------------------------------

let pkg = null
try {
  pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
} catch (err) {
  fail('package.json parse', err.message)
}
if (pkg) {
  pass('package.json parse')
  const need = ['name', 'version', 'main', 'license', 'scripts.check', 'scripts.smoke', 'scripts.dist', 'build.appId', 'build.win.icon']
  for (const key of need) {
    const val = key.split('.').reduce((o, k) => (o == null ? o : o[k]), pkg)
    if (val !== undefined) pass('package.json ' + key)
    else fail('package.json ' + key, 'missing')
  }
  const electronDep = (pkg.devDependencies && pkg.devDependencies.electron) || ''
  if (/^https:\/\/github\.com\/castlabs\/electron-releases#v\d+\.\d+\.\d+\+wvcus$/.test(electronDep)) {
    pass('electron dependency is castlabs Widevine build', electronDep)
  } else {
    fail('electron dependency', 'expected castlabs wvcus tag, got ' + electronDep)
  }
  if (pkg.main && fs.existsSync(path.join(ROOT, pkg.main))) pass('main entry exists', pkg.main)
  else fail('main entry', String(pkg.main))
  for (const t of (pkg.build && pkg.build.win && pkg.build.win.target) || []) {
    // may be a string or an object with .target
    const name = typeof t === 'string' ? t : t && t.target
    if (name === 'nsis' || name === 'portable') pass('win target ' + name)
    else fail('win target', String(name))
  }
}

// --- 4. referenced files ------------------------------------------------------

const mustExist = [
  'assets/icon.ico',
  'assets/icon.png',
  'src/ui/index.html',
  'src/ui/styles.css',
  'src/ui/app.js',
  'src/ui/newtab.html',
  'src/ui/smoke-test-page.html',
  'src/preload/ui-preload.js',
  'src/preload/guest-preload.js',
  'src/main/main.js',
  'src/main/adblock.js',
  'src/main/adblock-list.js',
  'src/main/bookmarks.js',
  'src/shared/parse-url.js',
  'src/config.js',
  'LICENSE',
  'README.md',
  '.github/workflows/ci.yml',
  '.github/workflows/release-windows.yml'
]
for (const f of mustExist) {
  if (fs.existsSync(path.join(ROOT, f))) pass('file ' + f)
  else fail('file ' + f, 'missing')
}

// index.html references
const html = fs.readFileSync(path.join(ROOT, 'src/ui/index.html'), 'utf8')
for (const ref of ['styles.css', 'app.js']) {
  if (html.includes(ref) && fs.existsSync(path.join(ROOT, 'src/ui', ref))) pass('index.html references ' + ref)
  else fail('index.html references ' + ref)
}

// icon.ico must contain a 256px image (required by electron-builder)
try {
  const ico = fs.readFileSync(path.join(ROOT, 'assets/icon.ico'))
  // ICONDIR: u16 reserved, u16 type, u16 count
  const count = ico.readUInt16LE(4)
  let has256 = false
  for (let i = 0; i < count; i++) {
    const w = ico.readUInt8(6 + i * 16)
    if (w === 0 || w >= 250) has256 = true // 0 means 256
  }
  if (has256) pass('icon.ico has a 256px image', count + ' images')
  else fail('icon.ico', 'no 256px image found')
} catch (err) {
  fail('icon.ico read', err.message)
}

// --- 5. workflows (YAML) ------------------------------------------------------

let yaml = null
try { yaml = require('js-yaml') } catch (_) { yaml = null }
if (!yaml) {
  warn('workflow YAML parse', 'js-yaml not installed; run npm install first')
} else {
  const wfDir = path.join(ROOT, '.github', 'workflows')
  for (const f of fs.readdirSync(wfDir).filter((n) => n.endsWith('.yml'))) {
    const p = path.join(wfDir, f)
    try {
      const doc = yaml.load(fs.readFileSync(p, 'utf8'))
      // js-yaml (YAML 1.2) keeps `on` as a string key; some YAML 1.1 parsers
      // turn it into boolean true. Empty trigger values (e.g. bare `push:`)
      // parse as null, so count the keys rather than testing truthiness.
      const on = doc.on !== undefined ? doc.on : (doc.true !== undefined ? doc.true : doc.True)
      const triggers = (on && typeof on === 'object') ? Object.keys(on) : []
      if (triggers.length) pass('workflow ' + f + ' triggers', triggers.join(', '))
      else fail('workflow ' + f + ' triggers', 'no push/pull_request/workflow_dispatch trigger')
      const text = fs.readFileSync(p, 'utf8')
      if (f.startsWith('release-')) {
        if (text.includes('windows-latest') && text.includes('electron-builder --win')) {
          pass('workflow ' + f + ' builds Windows exe')
        } else fail('workflow ' + f, 'missing windows-latest or electron-builder --win')
      }
      if (f === 'ci.yml' && text.includes('npm run check')) pass('workflow ci.yml runs checks')
    } catch (err) {
      fail('workflow ' + f, err.message)
    }
  }
}

// --- summary -------------------------------------------------------------------

console.log('')
console.log('Bubble checks: ' + (failures === 0 ? 'ALL PASSED' : failures + ' FAILED') +
  (warnings ? ' (' + warnings + ' warning' + (warnings > 1 ? 's' : '') + ')' : '') +
  ' — ' + jsFiles.length + ' JS files checked')
process.exit(failures === 0 ? 0 : 1)
