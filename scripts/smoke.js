// Bubble — end-to-end smoke test. Runs the real app headless (CI: under Xvfb)
// and watches the main process's SMOKE_* report:
//
//   BUBBLE_SMOKE=1 electron .
//
// Phase 1 (main): unit checks — address-bar parsing, ad-block matcher,
//   bookmarks round-trip.
// Phase 2 (UI): boots, opens the new-tab page, guest announces itself.
// Phase 3 (UI): tab lifecycle — create a second tab, sleep it (guest process
//   released), wake it, navigate tab 1 through the address bar, close tab 2.
//
// Exit code 0 only when SMOKE_OK is printed and no SMOKE_FAIL line appears.
'use strict'

const { spawn } = require('child_process')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', '.bin', 'electron')

const args = ['.']
if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu')

const child = spawn(ELECTRON, args, {
  cwd: ROOT,
  env: Object.assign({}, process.env, { BUBBLE_SMOKE: '1' }),
  stdio: ['ignore', 'pipe', 'pipe']
})

let out = ''
const lines = []
const collect = (stream) => {
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    out += chunk
    let idx
    while ((idx = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, idx).trim()
      out = out.slice(idx + 1)
      if (line) lines.push(line)
      if (/^SMOKE_(PASS|FAIL)/.test(line)) console.log(line)
    }
  })
}
collect(child.stdout)
collect(child.stderr)

const TIMEOUT_MS = 120000
const timer = setTimeout(() => {
  console.error('SMOKE_FAIL harness timeout after ' + TIMEOUT_MS + 'ms')
  child.kill('SIGKILL')
  process.exit(1)
}, TIMEOUT_MS)

child.on('exit', (code, signal) => {
  clearTimeout(timer)
  const all = lines.join('\n')
  const ok = all.includes('SMOKE_OK') && !lines.some((l) => l.startsWith('SMOKE_FAIL'))
  const passes = lines.filter((l) => l.startsWith('SMOKE_PASS')).length
  const fails = lines.filter((l) => l.startsWith('SMOKE_FAIL')).length
  console.log('')
  console.log('Smoke result: ' + (ok ? 'PASS' : 'FAIL') +
    ' (' + passes + ' assertions passed, ' + fails + ' failed, electron exit ' +
    (signal || code) + ')')
  process.exit(ok ? 0 : 1)
})
