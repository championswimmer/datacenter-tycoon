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
| Bundle budgets | 2D `perf:budgets` (150 KB gzip JS, 30 KB CSS) untouched; three.js/R3F live in the 3D bundle only | three.js, R3F, drei and postprocessing must stay in a lazy chunk that `checkPerfBudgets.mjs` still measures; any slip breaks 2D CI |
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
- The 2D ↔ 3D entry point (default vs. start-screen choice, shared saves) is decided late in #161; saves stay
  compatible in both directions because both clients use the same persistence module.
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
- Cosmetic procedural content (district layout, trees, traffic) derives from `hash(seed, …)` in the client and never
  enters `GameState`.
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
| Bundler / dev | Vite (dev server on **port 5174**; `packages/web` owns 5173) |
| Tests | Vitest + jsdom (`src/test-setup.ts` mocks canvas 2D / `matchMedia` / `ResizeObserver`; WebGL is never created in jsdom — test pure modules and mount code against mocks) |
| Shared code | `@datacenter-tycoon/web/*` subpath exports (store, selectors, persistence, online sync, audio, router, dialogs) and `@datacenter-tycoon/game-logic` |

## Commands

```bash
npm run dev:web3d        # Vite dev server on http://localhost:5174
npm run build:web3d      # tsc --noEmit && vite build → packages/web-3d/dist
npm run test:web3d       # vitest run
npm run typecheck -w @datacenter-tycoon/web-3d
npm run bench:tick -w @datacenter-tycoon/web-3d   # sim + RenderModel + SceneSync cost at 1k/5k/10k racks (needs build:logic)
```

The local API server only allows `http://localhost:5173` by default. To use online features from the 3D dev server, run it
with `CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174`.

## Layout

```
packages/web-3d/src/
├── main.tsx, App.tsx      # entry; start screen + session via the shared useAppSession
├── GameScreen.tsx         # route (hash) + projection state; lazy canvas + HUD overlay
├── engine/                # rendering core (#88): plain TypeScript, tested without a GPU
│   ├── engine.ts          #   composition root: controller + camera rig + input + prefs + transition
│   ├── sceneController.ts, sceneModule.ts, disposal.ts   # scene modules + disposal lifecycle (#89)
│   ├── scenes/            #   placeholder world/district/hall modules (replaced by later epics), `?bench=1` scene
│   ├── rendererFactory.ts, contextLoss.ts, adaptiveDpr.ts # the only WebGLRenderer construction (#90)
│   ├── cameraMath.ts, cameraRig.ts                         # damped near-isometric camera, bounds, 90° yaw (#91)
│   ├── desktopControls.ts, touchGestures.ts, touchControls.ts, cameraInput.ts, inputEvents.ts  # input (#92, #93)
│   ├── cameraPrefs.ts     #   persisted projection + per-scene yaw/zoom, `dctycoon.web3d.camera.v1` (#94)
│   ├── assetLoader.ts     #   GLTF + Meshopt + KTX2, cache, byte progress, per-scene disposal (#95)
│   ├── routes.ts, transition.ts                            # hash routes, dolly + fade (#96)
│   └── SceneHost.tsx, LoadingOverlay.tsx                   # the thin React layer
├── scenes/district/       # city district scene (#129): generator, campus lots, links, traffic + steam; HUD panel in hud/district/
├── scenes/hall/           # datacenter hall scene (#134): layout, floor, racks, cutaway, staff, overlays
├── hud/                   # overlay HUD: pointer-events none container, `auto` panels (shared TopBar, dialogs, scene nav, HUD menu, `HudDialog` panels for the shared 2D pages, rack inspector, placement/move hosts, 3D tutorial steps, hall overlay switcher in `hud/hall/`)
├── interaction/           # picking (hallPicking.ts, scene `pick()`), interaction store (hover/selection/placement/move), highlight frames + ghost, routePick
├── labels/                # pooled DOM in-world labels (projected on `engine.frameDone`, clipped around HUD)
├── audio/                 # 3D sfx + ambient hum scaling (shared attachAudioEvents handles the rest)
├── scene/                 # R3F <Canvas> mount (SceneCanvas), bench layout helpers
├── model/                 # RenderModel: pure `projectRenderModel(state, prev?)` → id-keyed render data (no three.js)
├── sync/                  # SceneSync: InstancedMeshSync / RackSceneSync, ResourceTracker, AnimationClock + cosmetic motion
├── testing/               # test-only state builders over public game-logic commands
├── look/                  # the look (#148): lighting rig, day/night, quality tiers, post chain, LUT, shadow-flag helper
├── hud/settings/          # display settings (gear): quality, projection, day/night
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
  restores it the canvas is remounted with a fresh renderer (no page reload; at most 3 per minute, then a Reload prompt).
- **Camera**: ~30° FOV, 45° pitch, yaw = `baseYawDeg` + k·90° (index 0..3, base 45° = the classic diagonal for district and
  hall), damped; target and distance are clamped to per-scene `SceneBounds`; orthographic keeps the perspective framing.
  **The world map is north-up**: its bounds set `baseYawDeg: 0` + `yawLocked` (north at the top, west on the left, same 45°
  pitch), so Q/E, the touch twist and any persisted yaw are ignored there. Its `framing` derives the zoom-1 and max-zoom-out
  distances from the viewport aspect (all eight regions fit 1280×800 and 390×844) and `clampTargetForView` keeps the view's
  centre-line footprint inside the map rectangle. Persisted camera prefs are data-version 2: a version-1 world view (diagonal
  yaw, zoom against the old default) is dropped on read and a stored world yaw is always read as 0. Do not rotate the world
  geometry to fake a yaw: picking, labels and bounds all assume the ground plane is axis-aligned. Input: right/middle-drag pan, wheel zoom toward the cursor, Q/E
  rotate, WASD/arrows pan (ignored in inputs/dialogs); touch: one-finger pan, pinch, two-finger twist snaps 90°, tap selects.
  Click/tap emit `Engine.select` (`ScreenSelectEvent` with NDC) for picking (#141).
- **Labels**: `LabelSpec.avoidOverlap` + `compactText` opt a label into `resolveLabelOverlaps` (labels/labelCollisions.ts, pure):
  higher priority wins; a colliding label tries its compact text in place, one step up, below, two up/down, else hides. The
  world region labels use it (e.g. phone: `DUB`, `FRA`, `DXB` lose their city name when the map is that dense).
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

## District scene (`src/scenes/district`, #129)

- `districtGenerator.ts` (pure, seeded by `hash(gameSeed, regionId)`, never in `GameState`), `districtLayout.ts` (`layoutDistrict`,
  `pickDistrict`, `lotAtPoint`), `infrastructureLinks.ts` (canonical views → feeds / yards / fibre), `lotModel.ts` (lot sizing,
  `attachmentParamsFor`), `terrain.ts` + `landmarks.ts`, `campus.ts`, `traffic.ts`, `steam.ts`, `districtScene.ts`.
- World origin = centre of the campus zone; 1 tile = 8 m. Slot sizes are `LOT_TILES`; changing a shell or attachment size may
  require changing them (a test fails when a shell + max attachments no longer fit).
- Placement is stable: lots depend only on (builtAtTick, id) order and spec class; never reorder or re-seed the generator without
  updating its inline snapshot on purpose.
- Ambient life: `districtQuality` (`quality.ts`) is the setting hook (`"low"` disables traffic and steam).

## The look (`src/look`, #148)

- `<LookRig>` (mounted by `SceneCanvas` after `SceneHost`) owns everything global: `LightingRig` (HemisphereLight + ONE
  shadow-casting DirectionalLight, frustum fitted to the camera footprint, radius quantised and light-space texel-snapped),
  the day/night `DayNightClock`, and the post chain (`LookEffects`). Scenes **do not add lights or backgrounds**.
- **Shadows for scene authors (world scene too):** scene factories are wrapped by `withShadowFlagsFactories`, so meshes get
  flags automatically: unlit (`MeshBasicMaterial`) and transparent meshes neither cast nor receive; flat meshes (height <
  `FLAT_HEIGHT`) receive only; everything else casts and receives. Override with `mesh.userData.look = { cast?, receive? }`
  (on a group it applies to the subtree; the mesh's own value wins). Meshes added later are picked up by a throttled re-walk
  after `update`. Call `applyShadowFlags(root)` directly if you add geometry outside `update`. At most one shadow map exists.
- **Chain order:** N8AO (disabled for orthographic) → Bloom (threshold 1.05, so only `toneMapped:false` / emissive LEDs and
  night windows bloom) → TiltShift (high only) → `children` slot (the interaction epic's Outline goes here) → ToneMapping
  (Khronos **Neutral**, not AgX: flat palette) → LUT (generated in code, display-referred) → SMAA. The low tier skips the
  composer entirely (renderer tone mapping + hardware MSAA). `setToneMappingOwner("postprocessing")` hands tone mapping over.
- **Pitfall:** R3F's `TiltShift` defaults `blendFunction` to 0 and brightens the frame; we pass `BlendFunction.NORMAL`.
- **Tiers** (`quality.ts`): low / medium / high toggle AO, tilt-shift, bloom + AO resolution, shadow map size, DPR cap and
  `districtQuality`. Phones (coarse pointer) start on low and auto stops at medium. `useQuality` drives the drei
  `PerformanceMonitor` (DPR ladder first, then tier steps; verdicts are ignored when frames are not continuous, because
  `frameloop="demand"` idles look like low fps). Prefs persist in `dctycoon.web3d.look.v1`. `prefers-reduced-motion` drops tilt-shift
  and freezes the sun.
- **QA URL flags** (not persisted): `?quality=low|medium|high|auto`, `?fx=-ao,-bloom,-tilt,-lut,-smaa,-post`,
  `?tod=0..1` (pin time of day).
- **Day/night:** a cosmetic day is 120 game days (`GAME_DAYS_PER_COSMETIC_DAY`), derived from tick + subtick + held tick
  fraction; the season comes from `tickToGameDate`. `nightGlow` (0..1) drives window emissive, rack LED intensity and the glass.
  Night is a bright blue hour on purpose; anything that should light up at night multiplies by `nightGlow.value`.
- **Theme:** `theme/sunny.css` overrides the shared `--bg-*`, `--fg-*`, `--neon-*`, radius and font tokens under
  `.web3d-theme` (class on `<html>`; the 2D client never loads it). Wrap UI that still uses hard-coded dark scrims in
  `.web3d-dark` to restore the neon tokens. `theme/sunny.test.ts` audits AA contrast.
- **Contact shadows** (drei) were not added: N8AO covers contact darkening on medium/high.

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
