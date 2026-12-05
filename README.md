# Bubble 🫧

A clean, fast web browser built on the Chromium engine, with built-in
tracker blocking, tab sleeping and **Widevine DRM support** (Netflix, Prime
Video, Disney+ and friends work). Ships as a one-click Windows installer and
a portable `.exe`, built by GitHub Actions.

| | |
| --- | --- |
| Engine | Chromium **156** (via [Electron for Content Security](https://github.com/castlabs/electron) 45.5.0 with Widevine CDM) |
| Platforms | Windows 10/11 x64 (installer + portable). macOS/Linux work in dev (Linux: DRM partially supported) |
| Resource diet | Built-in ad/tracker blocklist (~190 hosts), sleeping background tabs, no update service, no telemetry, spell-check off by default |
| UI | Custom dark theme: pill tabs, floating address bar, gradient new-tab page with clock and live Widevine status |

> **Why not a from-source Chromium fork?** Building Chromium requires ~100 GB
> of disk, 16+ GB RAM, a 20+ core machine and hours per build — and Widevine
> licensing from Google. GitHub's standard runners (4 cores / 16 GB RAM /
> ~14 GB free disk / 6 h job cap) cannot build it. Bubble instead uses the
> exact same rendering engine (Chromium 156) with the Widevine CDM legally
> bundled via castlabs, which builds to a Windows `.exe` on GitHub Actions in
> a few minutes. Everything is real, auditable JavaScript on top of the
> engine — see [CHECKS.md](CHECKS.md) for what was verified.

## Features

- **Tabs** — pill-shaped tabs with favicons, loading indicator, middle-click close, right-click menu (sleep / close / close others). Ctrl+click and `target=_blank` links open real tabs, not windows.
- **Tracker & ad blocking** — network-level blocking of ~190 well-known ad/analytics/tracking hosts *before* the requests are made. Live counter in the toolbar. Main frames are never blocked, so pages always load; only their trackers don't.
- **Tab sleeping** — background tabs unused for 10 minutes are put to sleep: their renderer process is destroyed and the tab shows a screenshot. One click resumes exactly where you were. Also available on demand from the tab's right-click menu.
- **Widevine DRM** — the new-tab page shows a live `Widevine DRM active` badge (checks `com.widevine.alpha` via EME). Streaming services that play in desktop Chrome play in Bubble.
- **Address bar** — URLs, hosts with ports, `localhost`, IP addresses and web search, handled like Chrome does. Ctrl+L focuses it.
- **Bookmarks** — star button (Ctrl+D), bookmarks bar with favicons, per-site chips, persisted to disk. The new-tab page turns your bookmarks into tiles.
- **New-tab page** — clock, greeting, search box, tiles, live DRM status. No network requests, no tracking.
- **Downloads** — save dialog, OS notification, toolbar flash, Ctrl+J opens the downloads folder.
- **Custom titlebar** — Bubble's own tabs on top, native Windows controls; mouse back/forward buttons work.
- **Keyboard shortcuts** — the full set Chrome users expect (table below).

## Build the Windows `.exe` on GitHub

1. **Create the repo**: on github.com → *New repository* → name it (e.g. `bubble-browser`) → *Create*.
2. **Upload the code**: on the empty repo page click *uploading an existing file*, drag in the **contents** of this folder (or push with git: `git init && git add . && git commit -m "Bubble" && git remote add origin <your-repo-url> && git push -u origin main`).
3. **Enable Actions**: repo → *Settings* → *Actions* → *General* → *Allow all actions and reusable workflows* (the default works too).
4. **Run the build**: repo → *Actions* tab → **Build Windows EXE** → *Run workflow* → *Run workflow*.
5. **Download**: when the run finishes (a few minutes), open the run → scroll to **Artifacts** → download **Bubble-Windows-exe**. It contains:
   - `Bubble-Setup-1.0.0.exe` — one-click installer
   - `Bubble-Portable-1.0.0.exe` — single-file portable browser
6. **Optional — publish a Release**: push a tag and the installers are attached to a GitHub Release automatically:
   ```
   git tag v1.0.0 && git push origin v1.0.0
   ```

Every push and pull request also runs the **CI** workflow: static checks plus
a real headless boot of the browser under Xvfb on Linux (see below).

> Private repos burn Actions minutes (Windows jobs bill 2×); public repos
> build for free. Artifacts from manual runs expire after 90 days — Releases
> keep files forever.

## Run from source

```bash
npm install          # installs Electron 45.5.0+wvcus (Widevine build)
npm start            # starts Bubble
```

> Newer npm versions gate install scripts behind an allowlist. If
> `npm start` complains that Electron is not installed, run
> `node node_modules/electron/install.js` once (the CI workflows do this
> automatically).

Build the Windows installers locally on a Windows machine:

```bash
npm run dist         # -> dist/Bubble-Setup-1.0.0.exe + dist/Bubble-Portable-1.0.0.exe
```

## Verification

Two commands, both wired into CI:

```bash
npm run check   # syntax of every JS file, package.json, require graph,
                # referenced assets, workflow YAML, dependency pin
npm run smoke   # boots the real app headless: address-bar parsing, the
                # ad-block matcher, the bookmarks store, the tab lifecycle
                # (create → sleep → wake → navigate → close), guest control
                # from the main process, window geometry
```

Full results and methodology: [CHECKS.md](CHECKS.md).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+T / Ctrl+W | new tab / close tab |
| Ctrl+Tab, Ctrl+Shift+Tab | next / previous tab |
| Ctrl+1…8, Ctrl+9 | jump to tab n / last tab |
| Ctrl+L, Alt+D, F6 | focus the address bar |
| Ctrl+D | bookmark the current page |
| Ctrl+R, F5 | reload |
| Alt+Left, Alt+Right | back / forward |
| Ctrl+= / Ctrl+- / Ctrl+0 | zoom in / out / reset |
| Ctrl+J | open the downloads folder |
| F12, Ctrl+Shift+I | DevTools for the current page |
| Esc (address bar) | restore the URL, leave the bar |

Right-click a tab to sleep it (frees its memory) or close others; right-click
a bookmark chip to open it in a new tab or remove it.

## Configuration — `src/config.js`

| Setting | Default | Meaning |
| --- | --- | --- |
| `SEARCH_ENGINE` | `google` | `google` / `duckduckgo` / `bing` / `brave` — used by the address bar and the new-tab page |
| `SLEEP_MINUTES` | `10` | minutes of inactivity before a background tab sleeps (`0` disables) |
| `SPELLCHECK` | `false` | Chromium spell-checker (saves a dictionary download and memory when off) |
| `PARTITION` | `persist:bubble` | session partition — `"persist:"` keeps cookies/logins across restarts |

The blocklist is a plain array of hostnames — extend it in
`src/main/adblock-list.js`.

### Renaming the browser (e.g. to "Prism")

Three places carry the name: `APP_NAME` in `src/config.js`, and
`productName` / `name` in `package.json` (the installer, exe and app-id names
follow from those). Change them, bump `version`, build.

## Project structure

```
src/
  config.js              central configuration (shared, plain data)
  shared/parse-url.js    address-bar input parser (shared logic + tests)
  main/
    main.js              window, guest views (one WebContentsView per tab),
                         shortcuts, downloads, DRM components, smoke harness
    adblock.js           request blocker on the session
    adblock-list.js      the host blocklist (~190 hosts)
    bookmarks.js         JSON bookmark store
  preload/
    guest-preload.js     runs in every page: tab identity handshake,
                         BubbleNTP bridge (new-tab page only; normal pages
                         get no APIs at all)
    ui-preload.js        the browser UI's IPC surface
  ui/
    index.html           the browser chrome (titlebar, tabs, navbar)
    styles.css           the theme
    app.js               tab strip, address bar, bookmarks, sleeping, smoke
    newtab.html          the new-tab page (clock, search, tiles, DRM badge)
    smoke-test-page.html  local page used as a navigation target by tests
scripts/
    check.js             static checks (CI)
    smoke.js             end-to-end runner (CI, headless)
.github/workflows/
    ci.yml               checks + headless smoke test on every push/PR
    release-windows.yml  builds Bubble-Setup.exe / Bubble-Portable.exe
```

### A note on the architecture

Electron 45's `<webview>` element is a plain DOM element: it fires events
but exposes **no methods** (`loadURL`, `setZoomLevel`, `capturePage`, … are
all gone) and its guest never picks up the element's height. Bubble
therefore runs every tab as a `WebContentsView` owned by the main process —
the approach Electron recommends — and identifies tabs by an id passed
through the new-tab page URL and persisted in `window.name` by a tiny
preload. Guest pages themselves are fully sandboxed with `contextIsolation`
on and no bridge exposed to web content. `CHECKS.md` documents the probes
that established all of this.

## Limitations & roadmap

- Tab drag-to-reorder, history page, find-in-page, per-site zoom memory,
  light theme and session restore are not implemented yet.
- Sleeping tabs reload when resumed (like Chrome's Memory Saver discard);
  form state in a slept tab is not restored.
- On Linux, castlabs' Widevine support is partial (no persistent licenses);
  Windows (the shipped target) is fully supported.
- Production VMP signing for public releases of your own: sign up for the
  free castlabs [EVS service](https://github.com/castlabs/electron-releases/wiki/EVS)
  — dev-signed builds (the default here) already play on Widevine UAT servers
  and most production services.

## Licenses & notices

- Bubble's own code: MIT (see [LICENSE](LICENSE)).
- [Electron](https://electronjs.org) / Chromium: MIT / BSD-style, © Electron
  contributors and The Chromium Authors.
- [Electron for Content Security](https://github.com/castlabs/electron)
  (castlabs): MIT; bundles Google's **Widevine Content Decryption Module**,
  which is proprietary and subject to Google's Widevine terms. If you
  distribute Bubble publicly, you must comply with those terms (free for
  development; see the castlabs EVS program for production signing).
