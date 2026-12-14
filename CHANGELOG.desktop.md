# Changelog — Desktop port

Changes relative to the upstream `main` branch (commit `e9b05e2`). All of the
below are currently uncommitted in the working tree.

---

## 1. Electron desktop shell

The upstream project is a pure web app served by Vite/HTTP. This port adds a
desktop host so the same bundle runs as a native Windows application, fully
offline, with no admin requirements.

### `electron/main.cjs` (new)
- **Custom protocol instead of `file://`.** Registers a privileged `app://`
  scheme (`standard`, `secure`, `supportFetchAPI`, `stream`, `corsEnabled`) via
  `protocol.registerSchemesAsPrivileged`, then serves the compiled bundle with
  `protocol.handle('app', ...)`.
  - A real, secure origin is required for the app's ES-module workers
    (pdf.js, gif.js), `fetch()` of local `.wasm` (FFmpeg), IndexedDB and
    WebCodecs to behave exactly as they do over `https`.
  - The page is loaded from `app://bundle/index.html` (production) or
    `VITE_DEV_SERVER_URL` (development).
- **asar-safe file serving.** Requests are resolved under `dist/`, normalized,
  and guarded against path traversal (`resolved.startsWith(DIST_DIR)`).
  Files are streamed with `Readable.toWeb(fs.createReadStream(...))` and a MIME
  map (`.js/.mjs/.wasm/.json/.png/.webp/.woff2/.mp4/...`). Using `fs` rather than
  `net.fetch(file://…)` is deliberate: Electron patches `fs` to read inside
  `app.asar`, but `net.fetch` does not. A directory/unknown path falls back to
  `index.html` (SPA behaviour).
- **Downloads → native Save dialog.** `session.defaultSession.on('will-download')`
  calls `item.setSaveDialogOptions(...)`, so every export (MP4/WebM/GIF/PNG/PDF)
  prompts for a destination instead of silently dropping into Downloads.
- **Security posture.** `contextIsolation: true`, `sandbox: true`,
  `nodeIntegration: false`, `webSecurity: true`. `setWindowOpenHandler` sends
  `http(s)` links to the OS browser and denies in-app windows; `will-navigate`
  only allows the dev URL or `app://`.
- **Diagnostics.** Logs `did-fail-load` and `render-process-gone` so packaged
  build failures are visible in stdout.

### `electron/preload.cjs` (new)
- Minimal `contextBridge` surface exposing only `dualviewDesktop`
  (`isDesktop`, `platform`, `versions`). No privileged APIs are needed: file
  input uses the standard picker and exports use the native Save dialog.

### `electron-builder.yml` (new)
- `appId: ai.dualview.desktop`, `productName: DualView`.
- Packages only `dist/**`, `electron/**`, `package.json` (the app is fully
  bundled by Vite, so `node_modules` is excluded from the asar).
- Windows targets: **NSIS installer** and **portable exe** (x64), `asar: true`,
  icon `build/icon.png`.
- NSIS is configured for a **per-user** install:
  - `perMachine: false` → installs under `%LOCALAPPDATA%\Programs\DualView`.
  - `allowElevation: false` → never triggers a UAC/admin prompt.
  - `allowToChangeInstallationDirectory`, desktop/Start-menu shortcuts.
  - Artifacts: `DualView-<version>-setup.exe`, `DualView-<version>-portable.exe`.

### `scripts/vendor-ffmpeg.mjs` (new)
- Copies `node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.{js,wasm}` into
  `public/ffmpeg-core/` so the FFmpeg WASM core is shipped in the bundle.
  Safe no-op if `@ffmpeg/core` is absent. Wired as the `prebuild` npm script.

### `src/lib/gifJs.ts` (new)
- Imports the bundled `gif.js-upgrade` (already a dependency) instead of
  injecting gif.js from a CDN.
- Publishes the constructor on `window.GIF` at import time, so the app's
  existing `if (!window.GIF)` guards become no-ops and never fetch the CDN.
- `gifWorkerUrl()` returns `${import.meta.env.BASE_URL}gif.worker.js`, resolving
  to the locally bundled worker (works under `app://` and `file://`).

### `build/icon.png` (new)
- Application icon derived from `public/favicon-512x512.png`.

---

## 2. Tooling & project configuration

### `package.json`
- `"main": "electron/main.cjs"` so Electron can launch the app.
- New scripts:
  - `prebuild` — vendors the FFmpeg core before every build.
  - `electron:dev` — runs Vite and Electron together via
    `concurrently`/`wait-on`/`cross-env`, pointing Electron at the dev server.
  - `electron:start` — build the web bundle, then launch Electron.
  - `dist` — build + produce both installer and portable.
  - `dist:portable`, `dist:installer` — individual targets.
- New devDependencies: `electron`, `electron-builder`, `concurrently`,
  `cross-env`, `wait-on`, `@ffmpeg/core`.

### `vite.config.ts`
- `base: './'` — emits relative asset URLs so the production build loads from
  the `app://` scheme (or `file://`) with no HTTP server. Without this, Vite's
  default absolute `/assets/...` paths break under a custom scheme.
- `build.target: 'chrome120'` — Electron ships a modern Chromium, so the bundle
  can target a newer engine.

### `.gitignore`
- Ignores generated/derived output: `release/` (electron-builder) and
  `public/ffmpeg-core/` (vendored WASM).

---

## 3. Offline hardening — removed all runtime CDN dependencies

The upstream app fetched several assets from CDNs at runtime, which fails in an
offline/sandboxed desktop app. Each was vendored locally.

### `src/lib/documentParser.ts` — PDF.js worker
- Before: `GlobalWorkerOptions.workerSrc = //cdnjs.cloudflare.com/.../pdf.worker.min.js`.
- After: the worker is imported as a Vite asset
  (`import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'`) and
  assigned to `workerSrc`. The worker (~1.07 MB) is emitted into `dist/assets`
  and served locally.

### `src/lib/gifEncoder.ts` — GIF encoder
- Before: dynamically injected `gif.js` from `cdnjs` and used the `cdnjs`
  worker URL; had a `loadGifJs()` promise/caching mechanism for the CDN script.
- After: statically imports bundled `gif.js-upgrade`, uses `gifWorkerUrl()` for
  the worker; `loadGifJs()` is now a no-op (kept so call sites are unchanged).

### `src/components/layout/ExportDialog.tsx` — four GIF encoders
- All four export flows (single-media, stitched, 3D, transition) used the
  `cdnjs` gif.js worker URL. Each now uses `gifWorkerUrl()`. The file also
  imports `../../lib/gifJs` for its `window.GIF` side effect.

### `src/lib/ffmpeg.ts` — FFmpeg WASM core
- Before: `baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm'`.
- After: `baseURL = ${import.meta.env.BASE_URL}ffmpeg-core`, served from the
  vendored `public/ffmpeg-core/`.
- Note: this module is currently **dead code** (only reachable through the
  unused `hooks/useExport.ts`); the default export path uses WebCodecs. It is
  hardened anyway so it works if re-enabled.

### `src/components/comparison/Model3DComparison.tsx` — 3D lighting
- Before: `<Environment preset="studio" />` from drei, which downloads an HDRI
  from a remote CDN at runtime.
- After: removed the `Environment` import/usage and replaced it with a
  self-contained rig — `ambientLight` (0.6), `hemisphereLight` (0.8) and two
  `directionalLight`s (1.4 / 0.5) — so the 3D mode renders offline.

---

## 4. Slider comparison — features and bug fixes

`src/components/comparison/SliderComparison.tsx` was substantially reworked
(~300 lines added / ~130 removed). `src/stores/projectStore.ts` gained new state.

### 4a. Scaling option for differing image sizes
- **Store:** added `imageFitMode: 'fit' | 'fill' | 'stretch'` and
  `setImageFitMode` (default `'fit'`).
  - `fit` — letterbox, whole image visible (preserves aspect).
  - `fill` — cover the frame, crop overflow (preserves aspect).
  - `stretch` — stretch to the frame exactly (may distort).
- **UI:** a `Scale` segmented control (Fit / Fill / Stretch), shown when both
  media are loaded, overlaid at the **top-left**.
- **Why it was needed / why it previously did nothing:** the media stage was
  always sized to the *contain* aspect ratio, so `object-fit: cover/fill`
  produced no visible difference. Now `fit` uses the letterboxed box while
  `fill`/`stretch` use the full viewport; `object-fit` on both layers follows
  the selected mode (`contain` / `cover` / `fill`).

### 4b. True synchronized zoom
- **Before:** layer A applied the zoom/pan transform to its *partial-size clip
  window*, while layer B transformed its full-size box. Because they used
  different transform origins (centres), A and B scaled about different points
  and drifted/artifacted when zoomed.
- **After:** both layers are full-viewport wrappers; the single shared transform
  lives on an inner full-size layer, so both scale about the same stage centre
  and stay pixel-aligned at every zoom/pan level.

### 4c. Wipe that covers the zoomed content
- **Before:** layer A was clipped by an `overflow:hidden` box sized to the 100%
  fitted rectangle, while layer B could render beyond it when zoomed — so beyond
  the original rectangle only B showed and the wipe could not extend over the
  zoomed content.
- **After:** the wipe is a screen-space `clip-path: inset(...)` on a full
  viewport wrapper, so the boundary spans the whole viewport and splits the
  zoomed/panned content correctly.

### 4d. Handle behaviour
- **Clamped to the visible image area:** at drag time and whenever zoom/fit
  changes, the divider is constrained to the visible intersection of the zoomed
  image with the viewport (via the `clampToVisible` helper and a re-clamp
  effect keyed on `zoom`, `imageFitMode`, `sliderOrientation`).
- **Fixed while panning:** panning must translate only the media, not the
  divider. Two fixes achieve this:
  - Divider **x** is `sliderPosition / 100` of the viewport — independent of
    pan (previously it was re-clamped against a moving visible rect, which
    dragged it).
  - Divider **extent** (line top/height, and the grip's centred position) is
    computed from the zoomed image area **ignoring pan** (`frameTop/frameBottom`,
  `frameLeft/frameRight`). Previously it used the pan-aware visible rect, so the
    handle slid along its own axis while panning.

### 4e. Drag-to-pan (previously non-functional)
- The container only had the wheel handler attached; `containerProps
  .onMouseDown/Move/Up/Leave` from `useSyncedZoom` were never bound, so panning
  did not work at all. They are now attached to the slider container.
- The divider handle's `mousedown`/`touchstart` now `stopPropagation()` so
  dragging the wipe does not simultaneously start a pan.

### 4f. Fullscreen
- New fullscreen toggle button at the **top-right** and an `F` keyboard
  shortcut. Uses the HTML Fullscreen API on the slider container
  (`requestFullscreen`/`exitFullscreen`) — works in the browser and in Electron
  (Electron puts the window fullscreen). `fullscreenchange` keeps the
  Maximize/Minimize icon in sync.
- The existing `H` shortcut (show/hide divider) is preserved.

### 4g. Vertical scrollbar
- When the zoomed image is taller than the viewport, a right-edge vertical
  scrollbar appears. Dragging its thumb pans vertically by mapping the scroll
  position onto the pan range (`panY`), and the thumb also reflects drag-panning
  of the image. It is hidden when the content fits, and over the drop-zone
  overlay.

### 4h. Overlay layout
- Zoom % + Reset: moved from top-centre to the **top-right**.
- Scale control: moved from bottom-centre to the **top-left**.
- "Replace media" upload buttons: moved to a second row (`top-16`) so they no
  longer collide with the corner overlays. Nothing overlays the image centre.

---

## 5. Store changes (`src/stores/projectStore.ts`)
- New exported type `ImageFitMode`.
- New state field `imageFitMode` (default `'fit'`) and action
  `setImageFitMode(mode)`.
- All other store behaviour is unchanged.

---

## 6. Verification
- `npm run build` passes (TypeScript `tsc -b` + Vite production build).
- Both artifacts produced and smoke-tested:
  - `release/DualView-1.0.0-portable.exe` (single exe, no install).
  - `release/DualView-1.0.0-setup.exe` (per-user NSIS installer).
  - Packaged app launches with no `did-fail-load` / `render-process-gone`.
- Copies placed in `../builds/`.

---

## 7. File change summary

| File | Change |
|------|--------|
| `electron/main.cjs` | **new** — main process, `app://` protocol, downloads, security |
| `electron/preload.cjs` | **new** — minimal context bridge |
| `electron-builder.yml` | **new** — NSIS (per-user) + portable targets |
| `scripts/vendor-ffmpeg.mjs` | **new** — vendor FFmpeg core into `public/` |
| `src/lib/gifJs.ts` | **new** — bundled gif.js + local worker URL |
| `build/icon.png` | **new** — app icon |
| `package.json` | `main`, 6 scripts, 6 dev deps |
| `vite.config.ts` | `base:'./'`, `build.target:'chrome120'` |
| `.gitignore` | ignore `release/`, `public/ffmpeg-core/` |
| `src/lib/documentParser.ts` | local PDF.js worker |
| `src/lib/gifEncoder.ts` | local gif.js/worker (no CDN) |
| `src/components/layout/ExportDialog.tsx` | 4 GIF workers → local URL |
| `src/lib/ffmpeg.ts` | local FFmpeg core (no CDN) |
| `src/components/comparison/Model3DComparison.tsx` | offline lighting (no HDRI) |
| `src/stores/projectStore.ts` | `imageFitMode` state/action |
| `src/components/comparison/SliderComparison.tsx` | scaling, zoom, wipe, handle, pan, fullscreen, scrollbar, layout |

---

## 8. Known intentional network use (not changed)
- **Open URL import** (`URLImport`) fetches a user-supplied URL by design.
- **Share QR** renders a QR via `api.qrserver.com`; cosmetic and could be
  vendored with a local QR library if full offline parity is required.
- Outbound `http(s)` links open in the OS browser by design.
