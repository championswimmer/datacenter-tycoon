# End-to-end checks for the 3D client

Everything here needs a browser with WebGL. CI and local runs use headless Chromium with SwiftShader (software GL), so
the numbers it produces say nothing about real GPUs: see "Real-device test script" below for what a person has to check.

## Automated (Playwright, `@playwright/test`)

| What | Command | Where |
|---|---|---|
| Visual regression: one screenshot per scene (world, district, hall) and per hall overlay | `npm run test:visual -w @datacenter-tycoon/web-3d` | `visual/scenes.spec.ts`, baselines in `visual/__screenshots__/` |
| Same, in the official Playwright Docker image (the baseline platform; use this to create/update baselines) | `npm run test:visual:docker -w @datacenter-tycoon/web-3d [-- --update-snapshots]` | `scripts/visual-docker.sh` |
| Rack build bar with a mouse (3D hall): tooltip, ghost, click-click placing, right drag pans, right click stops; 2D on a laptop-sized window (1366×650): wide-hall scrollbar above the bar, a held Enter places one rack | `npx playwright test e2e/build-palette` (from `packages/web-3d`; needs both builds) | `build-palette.spec.ts`, helpers in `support/build.ts` |
| Rack build bar on phones (390×844, 360×640, real touch), 2D and 3D: on screen on load, every rack type swipeable and ≥ 44 px, tap arms, two slot taps place two, ✕ stops, a blocked type says why | `npx playwright test e2e/touch/build-palette` | `touch/build-palette.spec.ts` |
| Region metric bars on the world map: bars, the switch, and the touch audit (swipe pans over a label, tap on a label selects its region, the sheet scrolls) | `npx playwright test region-bars` (from `packages/web-3d`; `WEB3D_PREVIEW_PORT=<port>` avoids a preview already on 4174) | `region-bars.spec.ts` |
| Phone touch audit: every screen at 390×844 and 360×640 with real touch input (tap targets, swipe-to-last-item, no clipped page); 3D game screens + the 2D start screen / tutorial | `npx playwright test e2e/touch` (from `packages/web-3d`; needs `npm run build:web` too) | `touch/mobile-audit.spec.ts`, `touch/mobile-audit-2d.spec.ts`, helpers in `support/touch.ts` |
| Region view + hall are orthographic only (no projection control); zooming out past the hall's furthest zoom leaves for its region and lands on that datacenter's lot; the region opens on the whole lot grid (1440×900 and 390×844) | `npx playwright test zoom-out-exit` (from `packages/web-3d`) | `zoom-out-exit.spec.ts` |
| First-rack "start the clock" nudge on phones (new games start paused): clear of the top bar, ≥ 44 px targets, touch audit, Start runs the clock | `npx playwright test start-nudge` (from `packages/web-3d`) | `touch/start-nudge.spec.ts` |
| Save storage (#50) in a real browser (2D client): an old `localStorage` save is migrated into IndexedDB, a rack placed in the game survives a reload via IndexedDB, a new game saves to IndexedDB | `npx playwright test storage` (from `packages/web-3d`; needs `npm run build:web`) | `storage/indexeddb-saves.spec.ts` |
| WebGL context loss in every scene (world, district, hall) via `WEBGL_lose_context`: lost then restored (same renderer draws again, game unchanged); never restorable (canvas remounted up to 3×/min, then the Reload prompt, and reloading loads the save). Runs in the web3d-visual job | `npx playwright test e2e/context-loss.spec.ts` (from `packages/web-3d`) | `context-loss.spec.ts` |
| Keyboard-only full build loop (start screen → build DC → place racks → inspect → accept contract) | `npx playwright test a11y` (from `packages/web-3d`) | `a11y/keyboard.spec.ts` |
| Throttled emulated phone (390×844, DPR 3, touch, CPU 4× via CDP) frame times of the `?bench=1&stats=1` world and a 1k-rack district / hall: rAF deltas, long frames, p50 / p95, `Performance.getMetrics`; writes `perf-results/phone-throttle.json`. SwiftShader numbers: trends, not fps. Not in `npx playwright test` (own config); nightly workflow `web3d-phone-perf.yml` | `npm run test:perf:phone -w @datacenter-tycoon/web-3d` (env `WEB3D_PERF_RACKS`, `WEB3D_PERF_SECONDS`, `WEB3D_PERF_CPU_RATE`, `WEB3D_PERF_REPORT`, `WEB3D_PREVIEW_PORT`) | `perf/phone-throttle.spec.ts`, `playwright.perf.config.ts` |
| Contrast of HUD text and in-world labels over the rendered scene (world, district, hall; day `?tod=0.5` and night `?tod=0.9`): axe-core `color-contrast` + a pixel audit of every text run against the canvas behind it (≥ 4.5:1, large text ≥ 3:1) | `npx playwright test scene-contrast` (from `packages/web-3d`; `CONTRAST_DEBUG=1` lists every run) | `a11y/scene-contrast.spec.ts`, maths + in-page probe in `support/contrast.ts` |
| Cross-engine: the `touch/`, `a11y/` and `storage/` specs on WebKit (`webkit-iphone` = iPhone 13, `webkit-ipad` = iPad gen 7 descriptors; the engine of iOS Safari) and desktop Firefox (`firefox-desktop`). Never the screenshot baselines. Needs both builds | `npm run test:cross-engine:docker -w @datacenter-tycoon/web-3d` (CI job `web3d-cross-engine`, not required) | `playwright.config.ts` projects; `support/browser.ts` `skipWithoutWebGL`, `support/touch.ts` `hasTouchDrag` |
| Perf budgets (draw calls, triangles, leak check) per scene and quality tier at 1k / 5k racks | `npm run perf:budgets -w @datacenter-tycoon/web-3d` | `scripts/perf-budgets.ts` |
| Download budgets | `npm run bundle:budgets -w @datacenter-tycoon/web-3d` (after a build) | `scripts/bundle-budgets.mjs` |
| Assembled Pages site (`/` + `/2d/`) | `bash scripts/assemble-pages.sh` (repo root) | `scripts/check-pages-layout.mjs` |

Build and assemble first (`npm run build:logic && npm run build:web && npm run build:web3d && bash scripts/assemble-pages.sh --no-build`): the specs run against the assembled static site on port 4174,
with production paths `/` and `/2d/` on the same origin. This is required for storage and client-handoff specs. Baselines are only valid when generated in Docker (fonts and rasteriser differ per platform); a
local non-Docker run is fine for debugging but will not match them. Updating a baseline is a deliberate act: say why in the
commit message. The world shot uses the scene's default camera, so a deliberate change to world framing needs a new world baseline.

A filter is matched against the whole file path, so start it with `e2e/` (`e2e/touch`, `e2e/build-palette`): a bare word can match the name of
the checkout folder and run everything.

`support/` holds the shared plumbing: `build.ts` (swipe to an icon, tap it, find tappable hall slots, read the ghost), `fixtures.ts` (1k/5k rack games), `showcase.ts` (the fixed-seed game for screenshots),
`saves.ts` (seeds `localStorage` in the pre-#50 format, which `persist.ts` migrates into IndexedDB on first load, so every spec also exercises the migration), `browser.ts` (launch, open a saved game, wait for a settled scene).
Specs read `window.__web3d` / `window.__web3dInteraction` / `window.__web3dProbe`, which exist only with `?debug=1`.

## Legacy manual scripts

`build-loop.e2e.mjs`, `move-and-labels.e2e.mjs` and `phone.e2e.mjs` are older standalone Playwright-core scripts (not part of CI):

```bash
npm run build -w @datacenter-tycoon/web-3d && npx vite preview --port 4173 &     # serves /, the scripts default to http://localhost:4173/?debug=1
PLAYWRIGHT_PKG=/path/to/package.json-with-playwright-core CHROME_PATH=/path/to/chrome \
  E2E_OUT=/tmp/shots node e2e/build-loop.e2e.mjs        # new game → build DC → hall → place racks → accept a contract
node e2e/move-and-labels.e2e.mjs                         # two DCs, labels vs HUD, "Move on map" → MoveRackModal
node e2e/phone.e2e.mjs                                   # 390×844 touch: bottom sheets, tap-to-place, inspector
```

## Real-device test script (manual, ~15 minutes per device)

The matrix of devices and the results live in the plan: `.agents/plans/055-3d-isometric-client.md` → "Real-device test
matrix (#159)". Record results there (status, date, tester, notes, fps numbers), one row per device.

Setup: open `https://dctycoon.arnav.tech/` (or a LAN preview: `npm run build:web3d && npx vite preview --host`, open
`http://<lan-ip>:4174/`). Start a game and build one datacenter with ~20 racks, or load a save with a big fleet.
Append `?stats=1` to see fps / frame time; `?quality=low|medium|high` pins a tier (otherwise auto).

1. **fps** — Open the world, the district and the hall in turn. Orbit (drag / Q-E) and zoom for 20 s in each. Note the fps
   readout and the tier auto settled on (Display settings, gear, bottom-left). Pass: world and district ≥ 50 fps on high-end
   and ≥ 30 fps on low-end phones, hall ≥ 30 fps with 1,000+ racks (a save with that many can be generated with the perf fixture).
2. **touch** — (phones/tablets) one-finger pan, pinch zoom, two-finger twist (should snap 90°), tap a region / lot / rack to
   select, pick a rack in the build bar (swipe it) and tap several empty slots, stop with ✕, open the inspector and move a rack. No page scroll or
   browser zoom while gesturing; bottom sheets do not hide the primary action.
3. **context loss** — On mobile, switch to another app for ~30 s and back (and lock/unlock the screen). The scene must come
   back (it may flash); if not, the game must offer a Reload prompt and the save must still load. On desktop, run
   `window.__web3d.gl.getContext().getExtension("WEBGL_lose_context").loseContext()` in the console with `?debug=1`.
4. **contrast** — In daylight/outdoors on a phone and on a laptop at 50 % brightness: read HUD text, in-world labels, overlay
   legends and the settings panel; day and night (`?tod=0.9`). Everything readable without squinting; note anything that is not.
5. **audio** — First tap unlocks audio; build and failure chimes play, the datacenter hum rises as you zoom in, mute
   (TopBar speaker) silences everything, and nothing plays before the first interaction.
6. **accessibility spot checks** — Keyboard: `L` opens the selection list, arrows move, Enter selects/places; `B` jumps to the build bar. Turn on the OS
   "reduce motion" setting: camera moves snap, racks appear without the drop-in, the sun stops, no tilt-shift.

File a GitHub issue per failure and link it from the matrix row.

## Cross-engine projects (WebKit and Firefox)

`playwright.config.ts` has four projects: `chromium` (everything, including `visual/` baselines), and `webkit-iphone`, `webkit-ipad`,
`firefox-desktop`, which only match `e2e/{touch,a11y,storage}/*.spec.ts`. Run them in the Playwright image (`npm run test:cross-engine:docker`);
a plain `npx playwright test` runs all four.

- **Baselines stay Chromium-only.** No per-engine PNGs; do not add `visual/` specs to the other projects.
- **Real iOS Safari is only partly covered.** Playwright's WebKit is the same engine family, not Safari: no iOS keyboard, no URL-bar resize,
  no real GPU, no private mode. IndexedDB failure modes (missing, `open()` throws, error event) are simulated in `storage/indexeddb-saves.spec.ts`.
- **Swipes:** raw touch drags need CDP (Chromium only). On WebKit/Firefox `support/touch.ts` replaces a drag with a `scrollBy` on the scroll container under the finger (mobile WebKit has no `mouse.wheel`), so
  those projects prove a scroller is reachable and its last control shows, but not `touch-action` or a canvas swallowing touches (Chromium keeps those).
- **WebGL:** WebKit has it (software). Playwright's Firefox has none in the image (`getContext("webgl2")` is null, `webgl.force-enabled` does not help), so
  3D specs call `skipWithoutWebGL(page)` and skip with that reason on Firefox; 2D specs, the 3D start screen and storage run everywhere. Any new spec that
  needs the 3D scene must call it first.
- **Real touch drags:** a spec that needs the finger to move the *camera* (not a scroller), e.g. `district-lots` "a swipe that starts on a lot pans the view", skips
  where `hasTouchDrag(page)` is false (WebKit, Firefox). The WebKit projects default to a phone / tablet viewport: specs written for a desktop layout (`scene-contrast`,
  the desktop `district-lots` case) pin `viewport` / `isMobile: false` themselves.
