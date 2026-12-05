# Bubble — verification report

Everything below was actually run (not estimated). Environment: Linux
sandbox, Node 24.23.0, npm 11.21.3, Xvfb virtual display, 2 CPU / 4 GB RAM.

## 1. Toolchain & dependency resolution

| Check | Result |
| --- | --- |
| `npm install` resolves the Widevine Electron (`https://github.com/castlabs/electron-releases#v45.5.0+wvcus`) | ✅ installed, `node_modules/electron/package.json` version = `45.5.0+wvcus` |
| Electron binary runs | ✅ `node_modules/electron/dist/electron --version` → `v45.5.0` |
| Engine version (verified live via `process.versions`) | ✅ `electron 45.5.0`, `chrome 156.0.8078.109`, `node 24.22.3` |
| `electron-builder` accepts the build config | ✅ resolved config, packaged, and produced installers (below) |
| GitHub-hosted runner capability for the build | ✅ Windows runner = 4 cores / 16 GB RAM / ~14 GB free SSD / 6 h job cap (docs.github.com) — Electron packaging fits; a from-source Chromium build (100 GB+ disk, 20+ cores) does not. |

Note for newer npm: install scripts are allowlisted; if the Electron binary
is missing after `npm install`, run `node node_modules/electron/install.js`
(the CI workflows include this step).

## 2. Static checks — `npm run check`

```
PASS  syntax (all 11 JS files under src/ and scripts/, via node --check)
PASS  require graph (every relative require resolves)
PASS  package.json fields, electron-builder win targets (nsis, portable)
PASS  electron dependency is a castlabs wvcus build (regex-verified)
PASS  all referenced files exist (icon.ico/.png, UI files, workflows, LICENSE, README)
PASS  icon.ico contains a 256px image (7 sizes, 16–256)
PASS  workflows parse as YAML (js-yaml) and have triggers; release builds Windows exe
Bubble checks: ALL PASSED — 11 JS files checked
```

## 3. End-to-end smoke test — `npm run smoke` (headless under Xvfb)

Boots the real app with the real Widevine Electron build. Output:

```
SMOKE_PASS parse example.com / example.com:8080/x / localhost:3000 /
           hello world / file:///… / notanaddress        (address-bar parser)
SMOKE_PASS adblock ad.doubleclick.net / doubleclick.net / sub.adsrvr.org /
           google.com / nodoubleclick.net                 (blocker matcher,
                                                          incl. suffix logic
                                                          and no false positives)
SMOKE_PASS bookmarks round-trip                          (add → list → remove)
SMOKE_PASS ui-ready                                      (browser UI booted)
SMOKE_PASS guest-hello-mapped — tab 1 -> wc 2            (guest identity handshake)
SMOKE_PASS hello-count — 1
SMOKE_PASS ui-phase4 — tab lifecycle (create/sleep/wake/navigate/close)
SMOKE_PASS hello-after-navigate — 2                      (same guest survives navigation)
SMOKE_PASS main-zoom — level 1                            (zoom applied from main)
SMOKE_PASS content-rect — {"x":8,"y":94,"width":1264,"height":718}
Smoke result: PASS (19 assertions passed, 0 failed, electron exit 0)
```

No renderer console errors during the run (any error fails the suite).

## 4. Visual render check — `electron . --render-check`

Headless boot; the window and every guest were captured, plus a
`desktopCapturer` **screenshot of the actual screen**:

- Guest view size: `1264×718` — correct; **tracks window resizes**
  (`1264×718 → 1250×704 → 1264×718`), on both stock and castlabs builds.
- Guest viewport (inside the page): `1053×598` logical (×1.2 DPR = 1264×718 physical) — correct.
- Screen capture: content region shows the dark new-tab page with 31,267
  tinted samples (orbs/clock/tiles) — the guest is genuinely visible on screen.
- The browser chrome renders (dark theme, tab pills, navbar).

## 5. Packaging — `electron-builder --win`

Run on Linux (the same command the Windows runner executes natively):

- Electron download: **fixed and verified** — electron-builder defaults to
  the official `electron/electron` releases, where the castlabs build 404s.
  `build.electronDownload.mirror` is pinned to
  `https://github.com/castlabs/electron-releases/releases/download/`
  (verified from castlabs' own `install.js`), after which packaging proceeds.
- Produced: `dist/Bubble-Setup-1.0.0.exe` (valid PE, NSIS one-click
  installer) and `dist/win-unpacked/Bubble.exe` (valid PE, 239.5 MB, the
  full Widevine Electron runtime).
- `app.asar` verified to contain all app files (26): `src/main/main.js`,
  `src/ui/*`, `src/preload/*`, `assets/icon.ico`, `package.json`, …
- The portable target and inner-exe icon embedding need `wine` on Linux
  (`spawn wine ENOENT`); on the GitHub Windows runner these steps run
  natively — this is why the release workflow runs on `windows-latest`.

## 6. API probes behind the architecture (Electron 45.5.0, verified by test)

1. `<webview>` element: DOM events fire (dom-ready, did-navigate,
   page-title-updated, …) but **all methods are gone** (`loadURL`,
   `setZoomLevel`, `capturePage`, `getWebContentsId` — element is a plain
   HTMLElement; confirmed against the shipped `electron.d.ts` and at
   runtime).
2. `<webview>` guest **height never syncs** from the element: the guest
   viewport latched at the default 150 px regardless of inline styles,
   attributes, pinned geometry, window visibility — while width tracked.
   Rebuilt on `WebContentsView` per tab instead (sizes verified correct and
   resize-tracking in §4).
3. `WebContentsView` guests have `getType() === 'window'`; guest wiring is
   therefore attached explicitly in `createGuestView` (popups, shortcuts,
   nav-state, title/favicon, crash, fullscreen), not via type filtering.
4. Popup routing: `window.open` / `target=_blank` from a guest is caught by
   the main-side `setWindowOpenHandler` and opened as a real tab (verified
   in probes; deny + open-tab flow exercised by the lifecycle test).
5. Chromium blocks top-frame `location.replace()` to `data:` URLs — tabs
   therefore navigate via `webContents.loadURL()` from the main process
   (verified working; smoke test uses a local `file://` page).

## 7. Known caveats

- `--render-check` and `BUBBLE_SMOKE=1` are dev/diagnostic modes (inert in
  normal use; they skip the single-instance lock and the Widevine component
  wait for determinism).
- Guest views do not appear in `webContents.capturePage()` of the window
  (separate native layers) — screen-level capture is used for verification.
- The Widevine CDM installs on first launch (castlabs component updater);
  the new-tab page reflects live status.
