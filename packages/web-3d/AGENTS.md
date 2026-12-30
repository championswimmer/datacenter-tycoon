# AGENTS.md — `@datacenter-tycoon/web-3d`

The cozy, low-poly, isometric **3D client** for Datacenter Tycoon (three.js + React Three Fiber). Tracked by the
phased plan [`.agents/plans/055-3d-isometric-client.md`](../../.agents/plans/055-3d-isometric-client.md) and GitHub
epic #79.

## Architecture Decision Record — package placement (#82)

**Status**: accepted (2026-12-20). **Decision: Option A — a new workspace `packages/web-3d`**
(`@datacenter-tycoon/web-3d`) that imports the store, selectors, persistence, online identity/sync, audio and the
management dialogs from `@datacenter-tycoon/web` through that package's `exports` map.

### Options considered

| | A. New workspace `packages/web-3d` | B. Lazy `/3d` route inside `packages/web` |
|---|---|---|
| Bundle budgets | 2D `perf:budgets` (150 KB gzip JS, 30 KB CSS; plus initial-load JS/CSS since #48) untouched; three.js/R3F live in the 3D bundle only | three.js, R3F, drei and postprocessing must stay in a lazy chunk that `checkPerfBudgets.mjs` still measures; any slip breaks 2D CI |
| Theme | Own sunny theme tokens; the web ADR ("neon, no engine baggage") stays intact | One CSS/theme surface for two opposite looks; needs scoping hacks |
| Deploy path | Its own Vite build output; deploy decision deferred to #161 (separate path or single origin) | Rides the existing `deploy-web.yml`, but needs per-route SPA entrypoints (the removed #76 `githubPagesSpaRoutes` plugin) |
| Test setup | Own Vitest + jsdom setup (WebGL/canvas mocks do not leak into 2D tests) | Canvas/WebGL mocks added to the shared `test-setup.ts` |
| Dependency graph | Explicit: `web-3d → web → game-logic`, and `web-3d → game-logic`; no cycles | Implicit; 3D code can reach into any 2D module |
| Cost | `packages/web` must export what 3D reuses (`exports` map, #85) | No exports needed, but 3D code lives in and sprawls through `packages/web` (this is what the removed attempt did: `Shell`, `TopBar`, `StartScreen` all grew 3D switch props) |

### Rationale

1. Option B was tried (#76, plan 054) and removed in `7cbb026`; it coupled the clients and put heavy engine
   dependencies next to the 2D budgets.
2. An explicit package boundary keeps 2D budgets and theme untouched and makes the 3D dependency graph auditable
   (`audit:query-boundary` scans `packages/web-3d/src` too).
3. The cost of Option A — exporting shared modules from `packages/web` — is small and is the same list of things
   the 3D client would have reused anyway (#85).

### Consequences

- `packages/web` gets an `exports` map with **subpath exports pointing at source** (`.ts`/`.tsx`). `web-3d` imports
  only via `@datacenter-tycoon/web/...` package names, never relative paths across packages, and its Vite/Vitest
  config handles the source (including CSS modules) like its own.
- The dependency direction is `web-3d → web → game-logic` (and `web-3d → game-logic`). `web` must never import
  `web-3d`. No circular deps.
- 3D is now the **same-origin default at `/`**, while 2D remains explicit at `/2d/`; the former `/3d/` path is a static
  redirect. Saves and identity stay compatible in both directions because both clients use the same persistence modules and
  `useAppSession`. Normal in-game switches snapshot/flush the exact session and auto-resume it by game id.
- Both clients are React 19 (R3F v9 / drei v10 require it).

## Rules

- **Render layer only. No game rules here.** All simulation, economy, capacity and legality logic lives in
  `@datacenter-tycoon/game-logic`. Derived gameplay answers come from game-logic query helpers (or the thin selectors
  exported by `@datacenter-tycoon/web`). If a read-only helper is missing, add it to `game-logic` (pure, tested, and
  rebuild the goja bundle via `packages/server-go/scripts/build-bundle.sh`), never to this package.
- Never read `dc.spec.powerCapacityKw`, `coolingCapacityBtuPerHr`, `bandwidthGbps`, `networkType` or `coolingType`; use the
  canonical infrastructure resolvers / query views. `npm run audit:query-boundary` scans `packages/web-3d/src`.
- Import game logic as `@datacenter-tycoon/game-logic`, shared web modules as `@datacenter-tycoon/web/<subpath>` — never
  relative paths across packages.
- The region **lot grid, roads and regional infrastructure** (power station, network switch, substation, cooling plant) and
  which lot each datacenter occupies are game logic (`Region.grid`, `Datacenter.lotId`, `regionLotViews`, `regionGridRoads`,
  plan 057): render them, never regenerate them. Only **cosmetic dressing** (trees, parks, houses, water, traffic, steam)
  derives from `hash(seed, …)` in the client and never enters `GameState`.
- The power station, substations and network exchange open the region's upgrades (plan 059): web's `RegionUtilityModal`,
  requested over `scenes/district/districtEvents.ts`. HUD code in the entry chunk takes their names from
  `render/infrastructureLabels.ts`, not from `infrastructureLots.ts` (which imports three).
- **Thousands of racks must never become React nodes.** Scenes are imperative three.js in plain TypeScript
  (`SceneController` / `SceneSync`, `InstancedMesh`); React/R3F is a thin mount + HUD layer.
- Render on demand (`<Canvas frameloop="demand">`); call `invalidate()` on state change, camera move or active animation.
- Only free/open-source deps (MIT/Apache/BSD/ISC) and CC0 assets; no third-party runtime asset fetches.
- `three`, `@react-three/fiber` (v9.x) and `@react-three/drei` (v10.x) are **pinned to exact versions**. Do not move to
  the R3F v10 / drei v11 betas without a new decision.
- Renderer-only data (e.g. rack form factor `heightU`) lives in this package, not in `game-logic`.
- TypeScript `strict`, ESM, ES2022; `camelCase` identifiers, `kebab-case` or existing-convention file names; tests live
  next to source as `*.test.ts(x)` (Vitest).
- HUD overlay: container `pointer-events: none`, interactive panels `pointer-events: auto`. Follow the phone drawer /
  bottom-sheet rules in `packages/web/AGENTS.md`.

## Stack

| Concern | Choice |
|---|---|
| Framework | React 19 + TypeScript (`strict`), ESM, ES2022 |
| 3D | `three` + `@react-three/fiber` v9 + `@react-three/drei` v10 (WebGL2 `WebGLRenderer`), `@react-three/postprocessing` + `postprocessing` |
| Bundler / dev | Vite (standalone package server on **port 5174**; root `dev:web` composes 3D at 5173 with 2D proxied under `/2d/`) |
| Tests | Vitest + jsdom (`src/test-setup.ts` mocks canvas 2D / `matchMedia` / `ResizeObserver`; WebGL is never created in jsdom — test pure modules and mount code against mocks) |
| Shared code | `@datacenter-tycoon/web/*` subpath exports (store, selectors, persistence, online sync, audio, router, dialogs) and `@datacenter-tycoon/game-logic` |

## Commands

```bash
npm run dev:web3d        # composed Vite dev site on http://localhost:5173
npm run build:web3d      # tsc --noEmit && vite build → packages/web-3d/dist
npm run test:web3d       # vitest run
npm run typecheck -w @datacenter-tycoon/web-3d
npm run bench:tick -w @datacenter-tycoon/web-3d   # sim + RenderModel + SceneSync cost at 1k/5k/10k racks (needs build:logic)

# release checks (need `npm run build:logic` and `npm run build:web3d` first; Chromium via `npx playwright install chromium`)
npm run perf:budgets -w @datacenter-tycoon/web-3d      # draw calls / triangles / leak check, all scenes and tiers (~100 s)
npm run bundle:budgets -w @datacenter-tycoon/web-3d    # download budgets from dist/
npm run test:visual:docker -w @datacenter-tycoon/web-3d [-- --update-snapshots]   # screenshot regression in the Playwright image
npx playwright test a11y                                # keyboard-only build loop (from packages/web-3d)
npm run test:cross-engine:docker -w @datacenter-tycoon/web-3d   # touch/a11y/storage specs on WebKit (iPhone 13, iPad gen 7) + Firefox
bash scripts/assemble-pages.sh                          # (repo root) build 3D root + 2D /2d/, verify the layout
```

The composed client uses `http://localhost:5173`, which is allowed by the local API server by default. Standalone package
servers are for package-specific work and do not share origin/session storage.

## Layout

```
packages/web-3d/src/
├── main.tsx, App.tsx      # entry; start screen + session via the shared useAppSession
├── GameScreen.tsx         # route (hash) + projection state; lazy canvas + HUD overlay
├── engine/                # rendering core (#88): plain TypeScript, tested without a GPU
│   ├── engine.ts          #   composition root: controller + camera rig + input + prefs + transition
│   ├── sceneController.ts, sceneModule.ts, disposal.ts   # scene modules + disposal lifecycle (#89)
│   ├── scenes/            #   placeholder scene modules + `?bench=1` scene (the real scenes live in src/scenes/*)
│   ├── motionPrefs.ts     #   `prefers-reduced-motion` in one place (#160)
│   ├── rendererFactory.ts, contextLoss.ts, adaptiveDpr.ts # the only WebGLRenderer construction (#90)
│   ├── cameraMath.ts, cameraRig.ts                         # damped near-isometric camera, bounds, 90° yaw (#91)
│   ├── desktopControls.ts, touchGestures.ts, touchControls.ts, cameraInput.ts, inputEvents.ts  # input (#92, #93)
│   ├── cameraPrefs.ts     #   persisted projection + per-scene yaw/zoom, `dctycoon.web3d.camera.v1` (#94)
│   ├── assetLoader.ts     #   GLTF + Meshopt + KTX2, cache, byte progress, per-scene disposal (#95)
│   ├── routes.ts, transition.ts                            # hash routes, dolly + fade (#96)
│   └── SceneHost.tsx, LoadingOverlay.tsx                   # the thin React layer
├── scenes/world/          # world map scene (#123): `world.glb` land, region dioramas, pins, overlays, `worldUiStore`
├── scenes/district/       # city district scene (#129, plan 057): grid-driven generator, lots, links, traffic + steam; HUD panel in hud/district/
├── scenes/hall/           # datacenter hall scene (#134): layout, floor, coolant pipes, racks, cutaway, staff, overlays
├── hud/                   # overlay HUD: pointer-events none container, `auto` panels (shared TopBar, dialogs, scene nav, HUD menu, `HudDialog` panels for the shared 2D pages, rack inspector, build bar dock in `hud/build-bar/`, move host, 3D tutorial steps, hall overlay switcher in `hud/hall/`)
├── interaction/           # picking (hallPicking.ts, scene `pick()`), interaction store (hover/selection/build/move), highlight frames + ghost, routePick
├── labels/                # pooled DOM in-world labels (projected on `engine.frameDone`, clipped around HUD)
├── audio/                 # 3D sfx + ambient hum scaling (shared attachAudioEvents handles the rest)
├── scene/                 # R3F <Canvas> mount (SceneCanvas), bench layout helpers
├── model/                 # RenderModel: pure `projectRenderModel(state, prev?)` → id-keyed render data (no three.js)
├── sync/                  # SceneSync: InstancedMeshSync / RackSceneSync, ResourceTracker, AnimationClock + cosmetic motion
├── testing/               # test-only state builders over public game-logic commands
├── look/                  # the look (#148): lighting rig, day/night, quality tiers, post chain, LUT, shadow-flag helper
├── hud/settings/          # display settings (gear): quality, projection, day/night, link to the 2D client
├── hud/selection/         # keyboard "Selection list" (#160): focusable listbox over whatever the scene lets you pick
├── hud/world/             # world HUD: region panel, data-overlay switcher with legend, contract hints
├── session/               # tests that pin the shared-storage contract with the 2D client (`saveCompat.test.tsx`)
├── theme/                 # 3D client base styles + `sunny.css` token overrides (#154)
└── test-setup.ts
```

## Rendering core (engine/)

- **One `Engine` per canvas**, created by `SceneHost` in an effect and disposed on unmount. React props (route, projection,
  model) are forwarded; re-renders never recreate three.js objects. Frames are requested only on state change, camera move or
  active animation (`Engine.frame()` returns whether to render again; `frameloop="demand"`).
- **Scene modules** (`SceneModule`: `id`, `root`, `bounds`, `mount`, `update(model, dt)`, `unmount`, `dispose`, `preload?`) are
  registered in `engine/scenes/defaultScenes.ts`. Later epics replace the placeholder factories there. Resources shared
  between scenes (the palette material library) must be tagged with `markShared()` so scene disposal skips them; scenes
  unload (geometries/materials/textures disposed, assets released) when left, except the world, which stays loaded.
- **Renderer decisions** (`engine/rendererFactory.ts`): sRGB output; Khronos **Neutral** tone mapping (keeps flat palette colours as authored; AgX washed them out;
  once post-processing owns tone mapping call `setToneMappingOwner("postprocessing")`, see "The look"); `PCFShadowMap` (`PCFSoftShadowMap` was removed in three 0.187); DPR cap 2 desktop /
  1.5 coarse-pointer with `useAdaptiveDpr` stepping down from drei's `PerformanceMonitor`. R3F re-applies ACES after a custom
  `gl` factory, so `applyRendererSettings` is called again from `onCreated`.
- **Context loss**: `ContextLossGuard` cancels the loss event, waits, nudges `restoreContext()`, and if the browser never
  restores it the canvas is remounted with a fresh renderer (no page reload; at most 3 per minute, then a Reload prompt). Unit-tested in `engine/rendererFactory.test.ts`, end to end in `e2e/context-loss.spec.ts`.
- **Camera**: ~30° FOV, 45° pitch, yaw = `baseYawDeg` + k·90° (index 0..3, base 45° = the classic diagonal for district and
  hall), damped; target and distance are clamped to per-scene `SceneBounds`; orthographic keeps the perspective framing.
  **Projection**: the region view (district) and the datacenter hall are **always orthographic** (`projectionForScene`
  in `engine/types.ts`): no toggle, setting or URL param, and a stored `perspective` preference never applies there. Only the
  world map honours the persisted perspective / orthographic choice (HUD toggle + Display settings). **Zoom-out exit**: in
  the hall, a deliberate overshoot past the furthest zoom (wheel, trackpad pinch or two-finger pinch; accumulated
  threshold + hold + idle reset + post-navigation lockout, all in `engine/zoomOutExit.ts`) navigates to the hall's region
  through the module's `parentRoute()` and the normal scene navigation; a hint pill shows while overshooting.
  **Arrival framing:** when a scene opens, the engine asks the module's `focus(arrival)` (`SceneModule.focus`, `{ from }` = the
  route that was showing) where to look and, with `fit`, how much to frame (`SceneFocus { x, z, fit? }`); it re-resolves the
  viewport-dependent bounds first (`rig.refreshBounds()`: a scene may size its bounds in place once its layout exists) and then
  `rig.frame(target, fit)`. The district uses it for the whole lot grid by default, and for the **lot of the datacenter you came
  from** when `from` is a hall (zoom-out exit, the back button, any hall → region move; `from` is not part of the hash route, so
  the hash stays `#/region/<id>`). `SceneBounds.fit` (screen half extents, `diagonalViewFit`) makes the resolved `defaultDistance`
  AND `maxDistance` the distance at which that content fits the viewport (portrait phones included; the orthographic far plane is
  16 km for that), and pan room shrinks with zoom (`clampTargetForFit`: nothing at the furthest zoom-out, the whole rectangle
  once zoomed ~20 % in).
  **Zoom settle:** for 700 ms after a scene swap (and throughout its dolly) zoom gestures are ignored, and a gesture still arriving
  keeps being ignored until it pauses for 250 ms (`ZOOM_SETTLE_MS` / `ZOOM_QUIET_MS` in `engine.ts`): the tail of the wheel / trackpad
  momentum that zoomed out of the hall must not carry on zooming the lot framing of the region it lands in. The district scene's
  `overview` option (wired to "a rack move is in progress" in `defaultScenes.ts`) makes it ignore `arrival.from` and frame the whole
  grid, because a move needs every destination in view.
  **The world map is north-up**: its bounds set `baseYawDeg: 0` + `yawLocked` (north at the top, west on the left, same 45°
  pitch), so Q/E, the touch twist and any persisted yaw are ignored there. Its `framing` derives the zoom-1 and max-zoom-out
  distances from the viewport aspect (all eight regions fit 1280×800 and 390×844) and `clampTargetForView` keeps the view's
  centre-line footprint inside the map rectangle. Persisted camera prefs are data-version 2: a version-1 world view (diagonal
  yaw, zoom against the old default) is dropped on read and a stored world yaw is always read as 0. Do not rotate the world
  geometry to fake a yaw: picking, labels and bounds all assume the ground plane is axis-aligned. Input: right/middle-drag pan, wheel zoom toward the cursor, Q/E
  rotate, WASD/arrows pan (ignored in inputs/dialogs); touch: one-finger pan, pinch, two-finger twist snaps 90°, tap selects.
  Click/tap emit `Engine.select` (`ScreenSelectEvent` with NDC) for picking (#141).
  **Double-click / double-tap:** `CameraInput` stamps every select with `clickCount` (`engine/doubleSelect.ts`: ≤300 ms touch / ≤400 ms mouse, small slop, same pointer type, no camera gesture in between; the first select is never delayed). `InteractionController` only passes `clickCount: 2` to `routePick` when both selects hit the *same pick key*. Only the world acts on it today (a double on a region = `navigate` to its district, same as the panel's "Enter" button and Enter in the Selection list); district/hall treat it as a plain click. World labels are `pointer-events: none`, so the controller's `pickOverlay` (`labels/labelHit.ts`, reads `data-label-id` set by `LabelLayer`) resolves a label under the pointer to its region. The region panel starts click-through for ~340 ms (`regionPanelArm`) so the second tap of a double-tap on a spot the new bottom sheet covers still reaches the map.
- **Labels**: `LabelSpec.avoidOverlap` + `compactText` opt a label into `resolveLabelOverlaps` (labels/labelCollisions.ts, pure):
  higher priority wins; a colliding label tries its compact text in place, one step up, below, two up/down, else hides. The
  world region labels use it (e.g. phone: `DUB`, `FRA`, `DXB` lose their city name when the map is that dense). A label with `bars` (#179) goes
  full text + bars → compact text + bars → compact text without bars → hidden: the collision box includes the bar block, and the bars are
  dropped before a label is hidden. The bar rows are built once per pooled element and updated in place (`domWrites` stays flat when nothing changed).
  **District labels** (`labelSources.districtLabels`) all opt in too: a campus name (priority 10, `compactDatacenterName`: "Warehouse Datacenter" → "Warehouse"), the repairing / breach alerts
  (50 / 100, short forms `🔧 2`, `⚠ Breach`) and a tapped / hovered infrastructure lot name (60). `LabelSpec.compactBelowScale` is the zoomed-out level of detail: below that ground scale (CSS px per metre of
  an orthographic camera, `labelLayer.groundScale`; `DISTRICT_COMPACT_BELOW_SCALE` 0.6 ≈ a lot 62 px tall) the label uses its compact text even when nothing collides (`LabelBox.compactOnly`), so the whole-grid view
  and a phone's default view show short names that do not flip as neighbours move; a label that still collides hides (the Selection list names every campus, labels are `aria-hidden`). A desktop's default view (~0.86) keeps full names.
  Labels only come from game state (campuses, alerts, the tapped infrastructure lot): free buildable lots have no DOM label (the default one has the 3D BUILD HERE sign).
- **Routes**: `#/world`, `#/region/<regionId>`, `#/dc/<datacenterId>` (the 2D `#/dc/<id>/<tab>` form is accepted). Unknown
  regions/datacenters fall back to the world. Transitions are 700 ms (dolly + fade, swap at the midpoint, next scene preloaded
  meanwhile, holds if preload is slow, capped at 3 s).
- **Assets**: `AssetLoader` (cache by URL; `preload(sceneId, urls)`; `releaseScene(sceneId)` disposes assets nobody else owns).
  The Basis transcoder is emitted by Vite as a hashed same-origin asset (three's `KTX2Loader` resolves it via
  `new URL(..., import.meta.url)`), no copy step. There are no GLB assets yet; the loader is tested with mocks.

URL flags on the game screen: `?stats=1` shows an fps/frame-time readout, `?bench=1` swaps the world for the 5k-instanced-box
performance scene and renders every frame while orbiting (worst case, implies `stats`), `?debug=1` exposes
`window.__web3d = { engine, gl, assets }` for headless smoke tests (`gl.info.memory`, scene state).

## World map scene (`src/scenes/world`, #123)

- **Mesh**: `public/models/world.glb` is generated, committed and drift-tested; regenerate with `npm run world:build -w @datacenter-tycoon/web-3d`
  (needs the `world-atlas` / `topojson-client` dev dependencies; Natural Earth data is public domain). Keep it under 300 kB. The runtime loads it through the
  `AssetLoader` (owner `world`), swaps in the shared palette material and scatters decor from its biome swatches.
- **Coordinates**: `mapProjection.ts` is shared by the build script and the scene. `pctToWorld(Region.coordinates)` is where a region's site stands; the
  land is warped at build time so the real cities sit exactly there. `worldCurve(x, z)` is the slight map curvature — add it to the height of anything you put on the map.
- **State shared with the HUD**: `worldUiStore` (selected region, data overlay, viewed contract → highlighted regions). The scene subscribes in `mount`; the HUD
  (`src/hud/world`) writes to it. Clicks arrive through `pick()` → `routePick` → `selectRegion`.
- **Gameplay numbers** (overlay values, affinity sets) come from RenderModel regions and the store selectors, never recomputed here.
- **Region metric bars** (plan 056, #177): under every region name the pooled label draws five horizontal bars (power cost, wages, tax,
  power left, staff left; the `OVERLAY_MODES`). Longer = a higher value (min–max across the regions on the map, 12 % minimum, 50 % when all are
  equal); colour = goodness (green → amber → red from `badness`, flipped for the "remaining" metrics). `scenes/world/regionMetricBars.ts` (pure)
  builds the rows from `computeOverlayScale`, so they always agree with the overlays; `worldRegionLabelSpecs(model, anchor, ui, { showBars })` puts
  them on `LabelSpec.bars` and emphasises the active overlay's row. Never recompute a metric for the bars: add a mode to `OVERLAY_MODES` and a tag
  to `METRIC_GLYPHS` and they follow. The switch is `LookSettings.regionBars` (the "Bars" chip in `OverlaySwitcher`, with a legend strip);
  **default on, off on a phone** (`defaultRegionBars`: coarse pointer and ≤ 767 px): at 390 px the labels cannot sit apart and five of eight would lose
  their city name. Keep `BARS_BLOCK_WIDTH` / `barsBlockHeight` in `labelLayer.ts` in step with the `[data-part="bars"]` CSS (`Labels.module.css`).
  Labels stay `pointer-events: none`; a tap on a region label selects its region through `LabelLayer.hitTest` → `labels/labelHit.ts` →
  `InteractionController.pickAt` (world scene only). `e2e/region-bars.spec.ts` is the touch audit (swipe pans, tap selects, sheet scrolls).

## Procedural geometry (`src/render`, #103)

Every mesh is a **pure builder** in `src/render/` returning a `BufferGeometry` (merged with `mergeParts`) or a small `Group`;
the barrel `src/render/index.ts` exports them. Rules:

- Use the shared materials only (`getMaterials()` — palette Lambert, double-sided, unlit emissive, placeholder glass — plus the
  registered `rack` / `worker` shader materials). No per-model textures, no cloned materials. Colour comes from palette
  swatches (`palette.ts`: add a name at the END of `PALETTE`, never reorder) via the helpers in `geo.ts` (`box`, `cylinder`,
  `cone`, `floorPlane`, `gableRoof`, `part`, `mergeParts`, `instancesFrom`, `bakeGroup`).
- 1 unit = 1 m, +Y up, ground at y = 0, fronts face +Z. Repeated things are `InstancedMesh`es (one draw call per kind).
- Builders take the **effective** value as a plain param (`coolingType`, `onsiteGenerationKw`, `gridImportKw`, `networkType`,
  `rows × positionsPerRow`) — callers feed them from canonical infrastructure/upgrade views; never read `dc.spec.*` here.
- Deterministic: no `Math.random()`; cosmetic variety comes from `random.ts` `hash01(seed, …)`.
- Rack height lives in `rackFormFactor.ts` only (renderer-side; a test fails if a `RACK_CATALOG` spec has no entry).
- Racks: `createRackInstancedMesh(heightClass, capacity)` + `setRackInstance` / `setRackOverlay` / `setRackTime` (the SceneSync
  contract: instance attributes only, `mesh.count` is the caller's). Workers: `createWorkerCrowd`, `setWorkerTime`.
- To add a prop: write `src/render/<prop>.ts` + `<prop>.test.ts` (vertex budget, bounding box vs requested size, determinism,
  `usesOnlyRegisteredMaterials`), export it from `index.ts`, add it to `gallery.ts`. Assets other than code (GLB) follow
  `scripts/assets/README.md`; credits live in `assets/credits.json` (→ `assets/LICENSES.md`).

## Hall coolant pipes (liquid halls only)

When the EFFECTIVE cooling type (`RenderDatacenter.infrastructure.coolingType`) is `liquid` (a hyperscale hall, or a warehouse after its cooling track reaches liquid) the hall shows pipes under the raised floor; air and hybrid halls show none.

- `scenes/hall/hallCoolantPipes.ts` (pure, tested): `planCoolantPipes(dc)` → trunks, one slot entry per grid slot, pipe segments and floor openings. One SUPPLY (blue `skyDeep`) + RETURN (`copper`) trunk pair per cold aisle (outer ones included), snapped to a floor-tile row; the north outer aisle doubles as the CDU header (a supply and a return drop per CDU); a two-pipe header on the east end joins the trunks. Every slot (occupied or empty) gets a supply + return branch to two risers in front of the slot. `coolantKey(dc)` is the rebuild key.
- `render/coolantPipes.ts`: geometry builders (`buildCoolantNetworkGeometry` = every pipe + flange + trench liner merged into ONE mesh, `buildGrateTileGeometry`, `buildCoolantFittingGeometry("connected" | "capped")`, `buildCoolantSample` for the gallery). Heights: `COOLANT_Y` (trunks right under the grating, branches lower, supply header lowest).
- `HallFloor.setGrates(openings)` swaps the tiles under the trunks for open grating (an extra instanced mesh tinted like the tiles it replaces, so every overlay incl. thermal stays consistent; the replaced tile instances are scaled to 0). `shell.floor` (the slab) is re-cut with `buildFloorSlabGeometry(width, depth, swatch, trench)` so the trench is real: **the shell slab fills y = -0.2…0, so pipes below its top would be invisible**; the ground under the cut is at y = -0.24. The two pipes of a trunk pair shift across their tile row (`PAIR_SHIFTS`) so slot risers keep `MIN_RISER_CLEARANCE` (0.1 m) from them; a sweep test covers rows 1–12 × positions 1–25.
- `scenes/hall/hallCoolantLayer.ts`: 2–3 draw calls (pipes, connected fittings, capped valves; a fitting mesh with no instances is hidden); the two fitting meshes follow occupancy (`setOccupancy`), nothing is rebuilt when racks come and go. `hallScene.ts` rebuilds it off `coolantKey`, so an `UpgradeDatacenter` to liquid shows it live. Cost: +3–4 draw calls (2–3 pipe layer + the grating) and about 15k triangles (warehouse) / 65k (hyperscale); no quality-tier switch yet because the hall scene does not see the tier.
- Visual baseline: `hall-liquid` (the hyperscale hall) in `e2e/visual/scenes.spec.ts`; regenerate in Docker when the look changes.

## District scene (`src/scenes/district`, #129)

- **Pipeline** (plan 057): `RenderRegion.grid` (game-logic `regionLotViews`: cols, rows, lots with kind + `occupantDatacenterId`) and `RenderDatacenter.lotId` →
  `districtGenerator.ts` (`generateDistrict(seed, regionId, grid)`, pure, cosmetic data never in `GameState`) → `districtLayout.ts` (`layoutDistrict`, `pickDistrict`) →
  `terrain.ts` (static: ground, grid-line roads, town, infrastructure props) + `campus.ts` (datacenters, free lots, yards) + `infrastructureLinks.ts` (+ `roadRouting.ts`, `infraProps.ts`) → `districtScene.ts`.
- **The skeleton is game logic.** Every lot of `Region.grid` is one uniform block of `LOT_TILES` (16 × 10 tiles = 128 × 80 m: the largest shell with all upgrade attachments; a test checks every style fits) with one road tile between lots
  (`LOT_PITCH`); roads are drawn on every `regionGridRoads` line (perimeter included) with the `render/roads.ts` tile set. A datacenter stands on **its persisted `lotId`**, centred
  (`lotOrigin`), with a cosmetic yard (`buildYards`: car park, trees, never inside `lotReservedRect`); free buildable lots are meadow + woodland, the default one (`defaultLotForNewDatacenter`
  order, first of `freeLots`) also has the "BUILD HERE" sign; infrastructure lots render `render/infrastructureLots.ts` props (48 m square at the road side of the lot, merged into ONE mesh).
  A datacenter whose `lotId` is not in the grid is not drawn (cannot happen with game-logic saves; never fall back to an invented slot).
- **Cosmetic dressing** only fills the `DISTRICT_MARGIN` (9 tiles) town ring around the grid (water edge + beach, WFC houses/shops/offices, parks, trees) and the lawn of infrastructure lots; it never overlaps lots or roads.
  `districtGenerator.test.ts` has an inline snapshot of every region: update it on purpose when the generator changes.
- **Links** (`infrastructureLinks.ts`): `powerTrunks` power station → every substation (always drawn: the lots exist), `powerFeeds` nearest substation → each datacenter with `gridImportKw > 0`,
  fibre members chain + first member → nearest network switch; all attach at the props' `anchors.feed` and route over the grid roads (`findRoadPath`). `traffic.ts` loops are the grid lines (one or two lots).
- **Picking / building:** `pickDistrict` → `{datacenter | freeLot | infrastructure}`; `ScenePick` is `buildLot{regionId, lotId}` / `infrastructure{regionId, lotId, infrastructureKind}`.
  `routePick` → `requestBuildDatacenter(regionId, lotId)` → `DistrictPanel` → `NewDatacenterModal lotId`. An infrastructure lot only shows its name (hover; on touch the tap keeps `hover`, see `InteractionController.onSelect`).
- World origin = centre of the lot grid; 1 tile = 8 m. Placement is stable: it depends only on `lotId`.
- Ambient life: `districtQuality` (`quality.ts`) is the setting hook (`"low"` disables traffic and steam and thins every group tagged `userData.thin` (town trees / buildings, free-lot woodland, yards) to `LOW_TIER_DENSITY`
  of its instances; instance lists are pre-shuffled so a prefix is a uniform sample).
- **Camera:** a region is ~1.2 km wide. `syncBounds` sets `bounds.fit = districtGridFit(layout)` (the lot grid + perimeter roads, padded for the HUD and
  buildings), so the default view and the furthest zoom-out both show the whole grid at any screen size (a phone portrait sees ~0.3 px/m: lots are
  ~35 px, so phones open zoomed in, see "Lot tap targets" below); the close-up limit is `minDistance` 30 (≈ 8 m of ground on screen). `districtFocus(layout, arrival)` is the grid centre + grid fit, or the
  arrival lot's centre + a fit of that lot with its road ring when `arrival.from` is a hall of a datacenter in this layout. The ground skirt beyond the
  town is 2.6 km so the phone's tall view never shows the sky.
- **Yard** (`campus.ts buildYards`): a lot is far larger than a garage / warehouse, so each datacenter gets a plot (the ground it reserves for upgrades
  + 8 m) with a low hedge on the sides that do not touch the lot edge, a car park in front (or beside, or none for a hyperscale campus that reserves
  the whole lot) and a driveway ramping up the kerb to the road; trees fill the rest of the lot outside the plot. The default free lot's "BUILD HERE"
  sign is drawn ×3 (`SIGN_SCALE`) so it reads from the whole-grid view.
- **Phone tier budget:** the default view shows the whole grid, so the low tier draws every road tile and the whole town at once: low tier uses flat road tiles (`assembleRoadGrid({ detail: "low" })`; a tier change rebuilds the terrain on the next model update) and `LOW_TIER_DENSITY = 0.12`. `perf:budgets` district / 5k / low: ~345k of 400k triangles.

## The look (`src/look`, #148)

- `<LookRig>` (mounted by `SceneCanvas` after `SceneHost`) owns everything global: `LightingRig` (HemisphereLight + ONE
  shadow-casting DirectionalLight, frustum fitted to the camera footprint, radius quantised and light-space texel-snapped),
  the day/night `DayNightClock`, and the post chain (`LookEffects`). Scenes **do not add lights or backgrounds**.
- **Shadows for scene authors (world scene too):** scene factories are wrapped by `withShadowFlagsFactories`, so meshes get
  flags automatically: unlit (`MeshBasicMaterial`) and transparent meshes neither cast nor receive; flat meshes (height <
  `FLAT_HEIGHT`) receive only; everything else casts and receives. Override with `mesh.userData.look = { cast?, receive? }`
  (on a group it applies to the subtree; the mesh's own value wins). Meshes added later are picked up by a throttled re-walk
  after `update`. Call `applyShadowFlags(root)` directly if you add geometry outside `update`. At most one shadow map exists.
- **Chain order:** N8AO (both projections; n8ao reads `camera.isOrthographicCamera` itself, so the always-orthographic hall and district get it; off on low) → Bloom (threshold 1.05, so only `toneMapped:false` / emissive LEDs and
  night windows bloom) → TiltShift (high only) → `children` slot (the interaction epic's Outline goes here) → ToneMapping
  (Khronos **Neutral**, not AgX: flat palette) → LUT (generated in code, display-referred) → SMAA. The low tier skips the
  composer entirely (renderer tone mapping + hardware MSAA). `setToneMappingOwner("postprocessing")` hands tone mapping over.
- **Pitfall:** R3F's `TiltShift` defaults `blendFunction` to 0 and brightens the frame; we pass `BlendFunction.NORMAL`.
- **Tiers** (`quality.ts`): low / medium / high toggle AO, tilt-shift, bloom + AO resolution, shadow map size, DPR cap and
  `districtQuality`. Phones (coarse pointer) start on low and auto stops at medium. `useQuality` drives the drei
  `PerformanceMonitor` (DPR ladder first, then tier steps; verdicts are ignored unless the demand loop has been driving itself for
  a full monitor window, because `frameloop="demand"` idles look like low fps). The idle signal is the renderer's own, not the frame gap:
  `scene/FrameTicker.tsx` reports after every frame whether another frame was already requested (`internal.frames > 0`, i.e. an
  `invalidate()` from inside the frame), and `FrameContinuity` (`look/quality.ts`) trusts verdicts after ≥ 2.5 s of such chained frames. A
  5 fps device that keeps rendering is therefore judged (and steps down); a page that renders on clicks, or short bursts of animation
  between idle periods, never is. `look/qualityGovernor.sim.test.tsx` covers both. Hysteresis in `governTier`: a tier step needs the pixel ratio to have been at its floor (down) / cap (up) for the judged window, a step up waits `STEP_UP_COOLDOWN_MS` (60 s) after a step down, and a step up undone within `STEP_UP_PROBATION_MS` lowers the auto ceiling. `look/qualityGovernor.sim.test.tsx` drives the real `useQuality` + drei `PerformanceMonitor` with a virtual clock and stubbed frame costs (down when slow, up when fast, bounded transitions over 10 simulated minutes); extend it when you touch the governor. Prefs persist in `dctycoon.web3d.look.v1`. `prefers-reduced-motion` drops tilt-shift
  and freezes the sun.
- **QA URL flags** (not persisted): `?quality=low|medium|high|auto`, `?fx=-ao,-bloom,-tilt,-lut,-smaa,-post`,
  `?tod=0..1` (pin the district's time of day).
- **Per-scene lighting:** only the **region (district) view** has a day/night cycle. The world map is one fixed daylight
  (`WORLD_SKY`, noon: the whole world is never day or night at once) and the datacenter hall is constant indoor lighting
  (`INDOOR_SKY`: neutral cool-white key light from almost overhead, no night glow). `LookRig` reads the shown scene from
  `getActiveEngine().route` each frame (it switches at the transition's fade midpoint) and calls `LookController.setEnvironment`;
  `?tod=` and the settings switch only affect the district.
- **Day/night (district):** a cosmetic day is 120 game days (`GAME_DAYS_PER_COSMETIC_DAY`), derived from tick + subtick + held tick
  fraction; the season comes from `tickToGameDate`. `nightGlow` (0..1) drives window emissive, rack LED intensity and the glass.
  Night is a bright blue hour on purpose; anything that should light up at night multiplies by `nightGlow.value`.
- **Theme:** `theme/sunny.css` overrides the shared `--bg-*`, `--fg-*`, `--neon-*`, radius and font tokens under
  `.web3d-theme` (class on `<html>`; the 2D client never loads it). Shared surfaces that paint their own dark glass (start screen,
  leaderboard, upgrade review, log footer, alert toast) expose `--start-*`, `--lb-*`, `--modal-*`, `--log-*`, `--alert-*` custom
  properties whose inline fallbacks are the night values (so 2D is unchanged); `sunny.css` sets them, and `theme/sunny.test.ts`
  fails if a shared module reads one that the theme does not set. `theme/sunny.test.ts` audits AA contrast.
- **Contact shadows** (drei) were not added: N8AO covers contact darkening on medium/high, in the orthographic hall and district too. It was gated off for orthographic cameras until #190 made those scenes ortho-only and removed AO from them by accident; do not re-add a projection gate (`LookEffects` has no `orthographic` prop). A zoomed-out district barely shows it (1.6 m radius at ~0.3 px/m); the hall and a zoomed-in district do.

## Importing shared web modules

`packages/web/package.json` exposes **source** subpath exports. `web-3d` compiles them as if they were its own files
(Vite handles CSS modules; `tsc --noEmit` type-checks them under this package's config).

```ts
import { StoreProvider, useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectCash } from "@datacenter-tycoon/web/store/selectors";
import { TopBar } from "@datacenter-tycoon/web/ui/topbar/TopBar";
```

The full list of exports is the `exports` map in `packages/web/package.json`. Add to it (not a relative import) when the 3D
client needs another shared module.

## Scenes at a glance

| Route | Scene | Module | What is in it |
|---|---|---|---|
| `#/world` | World map | `scenes/world/worldScene.ts` | Low-poly land from `public/models/world.glb`, one diorama per catalog region, pins and datacenter markers, data overlays (power cost, wages, tax, remaining pools), selection rings, region labels |
| `#/region/<id>` | City district | `scenes/district/districtScene.ts` | Region lot grid from game logic (roads on grid lines, infrastructure lots, datacenters on their lotId) in a seeded town, infrastructure links, traffic, steam |
| `#/dc/<id>` | Datacenter hall | `scenes/hall/hallScene.ts` | Cut-away hall, racks as instanced meshes (SceneSync), staff, equipment, health/power/thermal/network overlays |

All scenes are `SceneModule`s registered in `engine/scenes/defaultScenes.ts`. They read **only** the `RenderModel`
(`model/`, a pure projection of `GameState`) and canonical query helpers; interaction (hover, selection, placement, move) goes through
`interaction/` (`pick()` → `routePick`), and the HUD talks to scenes through stores (`interactionStore`, `worldUiStore`, `hallOverlayStore`).

## Assets and licences

- Meshes are code-generated (`src/render`) with one shared palette material; the only shipped binary assets are `public/models/world.glb`
  (generated from public-domain Natural Earth data, drift-tested, < 300 kB) and fonts (Fredoka, Nunito: SIL OFL, `@fontsource-variable`).
- The pipeline for any additional hand-made or third-party model, the 8 MiB asset guard (`npm run assets:check`) and the credits
  workflow (`assets/credits.json` → `assets/LICENSES.md`) are in [`scripts/assets/README.md`](./scripts/assets/README.md). Only CC0 / public-domain
  / permissively licensed (MIT, Apache-2.0, BSD, ISC, OFL fonts) assets and dependencies; nothing is fetched from third-party hosts at runtime.
- Devtools used for testing (Playwright, Apache-2.0) are dev dependencies only.

## Performance and release budgets (#155)

| Check | Command | Budget | Enforced in |
|---|---|---|---|
| Render cost per scene and tier at 1k and 5k racks | `perf:budgets` | desktop (high/medium) ≤ 300 draw calls and ≤ 2 M triangles; low tier ≤ 150 calls and ≤ 400 k triangles; no `renderer.info` growth over scene round trips | CI job `web3d-perf` |
| Download | `bundle:budgets` | initial ≤ 8 MB hard; regression budgets (measured + 15 %): initial 940 kB, initial JS 175 kB gzip, everything 2.075 MB, largest lazy chunk 335 kB; initial chunks must not contain `WebGLRenderer` | CI job `test` |
| Looks | `test:visual:docker` | `maxDiffPixelRatio` 0.015 per screenshot, Chromium project only | CI job `web3d-visual` (Playwright Docker image) |
| Cross-engine | `test:cross-engine:docker` | touch/a11y/storage specs on WebKit + Firefox; no baselines; 3D specs skip where the engine has no WebGL (Firefox) | CI job `web3d-cross-engine` (not required) |
| Throttled emulated-phone frame times (trend only, nightly, non-blocking) | `npm run test:perf:phone` | no fixed budget: sanity bounds only (frames arrive, no page errors); the JSON report has p50 / p95 and long-frame counts | workflow `web3d-phone-perf.yml` (schedule + `workflow_dispatch`), artifact `web3d-phone-perf-report`; excluded from `playwright test` (`testIgnore: **/perf/**`) |
| Unit-level guards | `npm test` | `entryGraph.test.ts` (entry import graph is three-free), `assets:check`, shadow/tier tests | CI job `test` |

How the pieces fit:

- **Keep three.js out of the first download.** Anything the start screen, HUD or `GameScreen` imports statically must not import `three`,
  R3F, drei or postprocessing, even transitively (a type-only import is fine). When a HUD component needs a constant that lives next
  to three code, split a three-free data module (`engine/dpr.ts`, `scenes/hall/hallOverlayLegend.ts`, `render/paletteData.ts` are examples) and re-export
  from the old module. `entryGraph.test.ts` prints the offending chain. `vite.config.ts` `manualChunks` pins `vendor-react` / `vendor-three` / `vendor-postprocessing`.
- **Perf fixtures** (`e2e/support/fixtures.ts`) build 199-rack halls (the biggest hall with free expansion slots) until the rack target is reached. The probe
  (`?debug=1`, `window.__web3dProbe.measureFrame()`) measures one frame with `renderer.info.autoReset` off. When a scene goes over budget, fix the scene
  (instancing, shadow flags, tier gating — see `applyTierShadows` in the district scene), do not raise the budget without saying why.
- **Visual regression.** Baselines (`e2e/visual/__screenshots__/`) are made in the pinned Playwright image (`scripts/visual-docker.sh`). A change in looks (palette,
  lighting, layout, camera framing, HUD) fails the diff on purpose: review the images (`playwright-report/` artifact in CI), then regenerate with
  `npm run test:visual:docker -w @datacenter-tycoon/web-3d -- --update-snapshots` and commit the PNGs with an explanation. The game is paused and the
  clock frozen so LEDs, traffic and workers never flake. Bump the image tag in `visual-docker.sh` and `pr-tests.yml` together with `@playwright/test`.
- **Real devices** cannot be automated; the matrix and manual script are in the plan (#159) and `e2e/README.md`.

## Building racks in the hall (plan 058)

- The bar is the shared 2D `RackPalette`, docked by `hud/build-bar/BuildPalette.tsx` (keyed by datacenter in `Hud`). The folder is **not** called `build/`: the root `.gitignore` ignores every `build/` directory, so files there are silently never committed.
- `interactionStore.build` (`{ datacenterId, specId } | null`) is the armed type: `arm` / `disarm` / `askToPickRack`, and a slot click goes `routePick` → `requestPlacement` → `BuildPalette`, which places with the shared `placeRack` (`@datacenter-tycoon/web/ui/floor/placeRack`) and answers with `confirmPlacement` (the Selection list announces it; `placed` survives an auto-stop).
- While armed: `planHighlights` draws the ghost at the hovered slot (legality from `interaction/slotStatus.ts`), the roof stays lifted (`liftHallRoof`), a click on a rack says the slot is taken, and a click on nothing keeps the type armed. Esc, a right click without drag (Control + click on a Mac) or the armed icon again stop building; a right drag pans.
- The dock reports its height to `Hud` (`--hud-dock-height`) so bottom panels stay above it; on phones and short screens the rack inspector takes its place. Per-kind colours are the `--rack-*` tokens (`theme/sunny.css`).
- Tests: `hud/build-loop.test.tsx`, `e2e/build-palette.spec.ts` (mouse, plus 2D laptop-window checks), `e2e/touch/build-palette.spec.ts` (phones, both clients). Specs drive the bar through `e2e/support/build.ts`.

## Accessibility (#160)

- **Selection list** (`src/hud/selection`): every pointer interaction has a keyboard path. `selectionItems.ts` builds the list for the current route
  (world: regions; district: datacenters + "Build a datacenter here"; hall: every slot row-major); `SelectionList.tsx` renders it as a listbox
  (`aria-activedescendant`, arrows / Home / End / PageUp / PageDown, Enter or Space to pick, Escape to back out, `L` to open) and picks through
  `routePick`, so it can never drift from what a click does. A live region announces the result. New pickable thing in a scene → add an item kind there.
- **Reduced motion:** use `prefersReducedMotion()` from `engine/motionPrefs.ts` (cached, test override `setReducedMotionOverride`) rather than reading the media query
  yourself. Anything that eases, bobs, blinks or animates cosmetically must check it (camera rig, transitions, `AnimationClock`, rack drop-in, sun and tilt-shift already do).
- Tests: `SelectionList.test.tsx` (jsdom build loop), `e2e/a11y/keyboard.spec.ts` (headless Chromium, no pointer).
- **Contrast over the scene** (`e2e/a11y/scene-contrast.spec.ts`, `e2e/support/contrast.ts`; part of the `web3d-visual` job): `theme/sunny.test.ts` audits the CSS tokens against each other; this audits what the
  player reads over the WebGL canvas, for the world, district and hall at day (`?tod=0.5`) and night (`?tod=0.9`; only the district actually changes, the other two prove `?tod` is inert).
  Two checks per scene: axe-core `color-contrast` on the DOM (it cannot see through a canvas: those nodes are "incomplete"), and a pixel audit: every visible text run (HUD and `[data-label-id]` labels, `::before` glyphs included) is
  composited, colour + its translucent backing plates, over every canvas pixel in its box (screenshot with the DOM hidden); the worst pixel must reach 4.5:1 (3:1 for large text). A control test strips the
  label plates and expects the audit to fail. The game is the "small" perf fixture with one DC's contracts set to breached, so info, warn and danger labels all exist. **New text on the HUD or a new label tone must pass it**:
  give label text a plate (`.label` in `Labels.module.css`), and use `--fg-0…2` for text (`--fg-3` is decorative only: a shared component that shows real text in it needs a token like `--topbar-meta-fg`
  that `sunny.css` raises). `CONTRAST_DEBUG=1` prints every run with its worst ratio. `@axe-core/playwright` / `axe-core` are MPL-2.0 dev dependencies (test-only, unmodified, never bundled): the one exception to the permissive-licence rule.

## Phones and touch (second QA pass)

- **The page is `overflow: hidden`** (the canvas owns every gesture), so anything taller than the viewport needs its own scroll container. The start screen
  lives in `App.module.css` `.startScroll` (fixed, `overflow-y: auto`, `overscroll-behavior: contain`); a card taller than a phone used to be clipped with no way to
  reach Play / Load. New full-page screens must do the same. Never put `overflow: hidden` + `min-height` on a full-page card without a scrolling ancestor.
- **Start screen layout** is token-driven (`--start-root-align`, `--start-panel-*`, `--start-banner-*` in `sunny.css`; defaults in `StartScreen.module.css` keep 2D
  identical): a compact card under the cover-art logo at ≥ 768 px (fits 1280×800 with the "2D version" link on screen), a short banner strip with the whole logo on phones.
  When overriding tokens that `:root.web3d-theme, .web3d-theme` also sets, use `:root.web3d-theme` inside the media query (specificity).
- **Top bar on phones:** `Hud` passes `compact={phone}` to the shared `TopBar` (≈ 100 px: cash, net/mo, date, speed controls; company, total revenue, revenue / opex per
  month and reliability behind the ▾ toggle, in flow). 2D keeps the original bar.
- **One scroll area per dialog:** `HudDialog`'s body sets `--embed-height: auto; --embed-overflow: visible; --embed-flex: none`; shared pages (`ContractsPage`,
  `DatacenterView`, `PowerView`, `FinancesPage`) read them (`overflow: var(--embed-overflow, …)`) and flow at natural height inside the body instead of pinning a header and
  scrolling an inner area. Horizontal-only scrollers (tab bars, chip rows) must set `overflow-y: hidden`. New shared pages with an inner scroller must read the same tokens.
- **Shared modals under the HUD:** `Hud.module.css` keeps every `[role="presentation"]` backdrop below the top bar and caps phone sheets to what is left; the session notice
  (`App.tsx`) hides while an `aria-modal` dialog is open (`useModalDialogOpen`). Phone bottom sheets (region panel, rack inspector) use `z-index: 3` so they cover the
  bottom-left cluster instead of hiding behind it.
- **Taps on the world map** (`scenes/world/regionHit.ts`): after the exact hit-cylinder ray, a tap within 28 CSS px of a pin selects that region
  (`SceneModule.pick` gets the canvas size as a 4th argument). Label taps have one path only: `labels/labelHit.ts` `pickRegionLabel` (DOM based, run first by the interaction controller). Double-tap works on both because the pick key is the region id.
- **Lot tap targets (district, `scenes/district/lotTapTargets.ts`):** a lot is 128 × 80 m, ~50 × 35 px when the whole ~1.1 km grid is on a phone, under the 44 px minimum.
  (1) **Framing:** `districtFocus` gets the canvas size (`SceneArrival.viewport`, from `rig.viewportSize`); when the whole-grid framing would show a lot's screen box under `MIN_LOT_TAP_PX` (44), the district opens on the zoom
  where it is exactly 44 (`tapFriendlyFit`), centred on the default build lot. The furthest zoom-out is unchanged (one pinch away shows the whole grid) and a rack move in progress (`overview`) keeps the whole grid.
  (2) **Forgiveness:** while a lot is under `FORGIVE_BELOW_PX` (66, 1.5 × 44) on screen, a tap that misses every exact hit box (the meadow around a campus, a road, the rim of a lot) selects the lot under the finger,
  else the nearest lot whose screen box grown to ≥ 44 px holds the tap (`pickDistrictOnScreen`, `SceneModule.pick`'s viewport argument, like the world pins). Laptops and desktops (lots ≥ 66 px) stay exact.
  Do not rely on the forgiveness alone: lot centres are only ~26 px apart on screen at the whole-grid zoom, so 44 px targets cannot all fit there; that is why the default view is zoomed in.
  A tap on an infrastructure lot keeps its name up on touch (`InteractionController` ignores the `pointerleave` a lifting finger fires). `e2e/touch/district-lots.spec.ts` is the audit (390×844 and 360×640: lot boxes,
  labels apart with nine campuses, taps land on THAT lot, swipe pans, infrastructure tap names it).
- **The sim pauses while the tutorial is open** (`@datacenter-tycoon/web/store/pauseWhileOpen`, used by 2D `Shell` and 3D `Hud`) and the previous speed returns on close.
- **New games start paused** (web `createFreshSession`); after the first rack the shared `StartTimelineNudge` appears in flow under the top bar (inside `topPanel`, so `--hud-top` includes it and nothing is covered) and ▶ pulses. e2e flows that expect time to pass after a fresh start must press ▶ (or the nudge's Start button) first.
- **Touch audit** (`e2e/touch/mobile-audit.spec.ts`, 3D; `mobile-audit-2d.spec.ts`, 2D start screen + tutorial; helpers in `e2e/support/touch.ts`): at 390×844 and 360×640, with real
  touch input (raw `Input.dispatchTouchEvent` drags, `page.touchscreen.tap`), every screen is checked for (1) every control hit by `elementFromPoint` at its centre, (2) every scroll
  container (vertical and horizontal rows) swiped to its last pixel, (3) every control on screen and tappable at some scroll position, (4) no clipped page. Add new screens/dialogs to the
  spec. It needs both builds plus assembly (`npm run build:logic && npm run build:web3d && npm run build:web && bash scripts/assemble-pages.sh --no-build`); `npx playwright test e2e/touch` from `packages/web-3d` runs it against the assembled same-origin static site.

## Deploy (#161)

- Production: 3D at `/`, optional 2D at `/2d/`, and a compatibility redirect at `/3d/`, all on the same GitHub Pages site.
  `vite.config.ts` uses the root base; the 2D build uses `/2d/`.
  (override with `WEB3D_BASE`). Use `import.meta.env.BASE_URL` for any URL to a file in `public/` (the world mesh does); never a bare `/models/...`.
- `scripts/assemble-pages.sh` (repo root) is what `deploy-web.yml` runs: build both, make the 3D output the root, copy the 2D output under `2d/`, emit the legacy redirect, verify with
  `scripts/check-pages-layout.mjs` (static server without rewrites; assets, fonts, `world.glb`, the KTX2 transcoder, same API origin, links).
- Same origin = same IndexedDB (game saves, #50) and `localStorage` (identity, tutorial flag, prefs) and no CORS change (the `Origin` header has no path). Save, identity and tutorial keys belong to the shared `@datacenter-tycoon/web`
  modules (saves are read asynchronously: see "Save storage" in `packages/web/AGENTS.md`); 3D-only prefs use the `dctycoon.web3d.` prefix. Do not add a 3D-only copy of a shared key.
- GitHub Pages cannot set headers, so every asset is content-hashed by Vite; do not reference built assets by a fixed name.
- API URL: resolved by `packages/web/src/online/config.ts` for both clients; the deploy builds both with the same environment.

## Known quirks

- **Hash bridge revert:** setting `#/dc/<id>` (or `#/region/<id>`) right after a fresh load while the route is still `#/world` can be rewritten back to `#/world` by
  `useHashPanels` (`hud/hudPanels.ts`: a bare `#/dc/<id>` is the 2D "close DC panel" action and re-syncs to the last scene route). Navigating world → district → hall, or
  using `engine.navigate`, works; the e2e specs go through the district. Fixing it needs a decision on the 2D hash grammar, so it is only documented here.
- `frameloop="demand"` idles look like low fps to `PerformanceMonitor`; verdicts are ignored unless frames were chained (each requested its successor) for a full window. A slow device that only renders short bursts (< 2.5 s) between idle periods never gets a verdict.
- The TopBar's alert toast is an in-flow strip under the bar in 3D (`--alert-position: relative` in `sunny.css`): the HUD measures the bar's
  height into `--hud-top`, so sheets, drawers, the overlay switcher and the tutorial card all start below it and can never be covered.
- `renderer.info` counters in headless Chromium (SwiftShader) are exact, but frame times are not representative of GPUs.

## How to add a procedural prop (step by step)

Example: a "water tower" for the district.

1. **Write the builder** `src/render/waterTower.ts` (builders in `src/render` use camelCase file names, e.g. `solar.ts`, `powerLines.ts`; export `buildWaterTower(params)`). Build from `geo.ts` helpers (`box`, `cylinder`, `cone`, `part`,
   `mergeParts`, `groupOf`) and colour every part with a palette swatch name (`box(w, h, d, "metal", { y })`, `part(geometry, "metalDark")`). 1 unit = 1 m, +Y up, ground at y = 0, front faces +Z. If you need a new
   colour, **append** a swatch to `PALETTE` in `render/paletteData.ts` (never reorder: the index is the atlas cell).
2. **Parameters, not state.** Take the effective values as plain params (size, seed). If the prop depends on game data, the caller passes values from a canonical query view.
   Never read `dc.spec.*` infrastructure fields; no `Math.random()` (use `hash01(seed, …)` from `random.ts`).
3. **Test it** in `src/render/waterTower.test.ts` next to the builder: vertex budget, bounding box matches the requested size, deterministic for the same seed,
   `usesOnlyRegisteredMaterials` from `materials.ts` (`sizeOf` / `boxOf` / `fingerprint` live in `testUtils.ts`; copy a case from `props.test.ts`).
4. **Export** it from `src/render/index.ts` and add it to `gallery.ts` (`buildGallery()` lays every builder out in labelled rows; its test checks the gallery renders).
5. **Use it in a scene** (e.g. `scenes/district/infraProps.ts` or the campus builder): add the mesh to the scene's group, use `InstancedMesh` via `instancesFrom` if there will be many.
   Meshes get shadow flags automatically; use `userData.look = { cast: false }` for things that should not cast (see "The look").
6. **Mind the budgets.** Run `npm run perf:budgets -w @datacenter-tycoon/web-3d -- --fixtures=1000` and, if the look of a scene changed on purpose, regenerate the
   visual baselines in Docker and look at the diff images before committing them.
7. **Assets:** if the prop must be a hand-made model instead, follow [`scripts/assets/README.md`](./scripts/assets/README.md) (CC0 or permissive licence, credits entry, size guard).
8. Update this file if you introduced a new convention.

