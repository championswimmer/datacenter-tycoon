---
name: 3D Isometric Client (three.js / React Three Fiber)
description: A cozy low-poly isometric 3D web client in packages/web-3d (three.js + R3F v9 + drei v10) that reuses the store, selectors, persistence, online sync and dialogs from @datacenter-tycoon/web.
status: started
created: 2026-12-20
updated: 2026-12-20
owner: web-3d
---

> GitHub epic: [#79](https://github.com/championswimmer/datacenter-tycoon/issues/79). Each phase below mirrors one
> sub-epic; each checklist item is one GitHub issue (`#NNN`). Tick items as the issues close.

## Progress

- [x] **Phase 1 — Foundations and workspace** ([#80](https://github.com/championswimmer/datacenter-tycoon/issues/80))
  - [x] #81 Plan: write `.agents/plans/055-3d-isometric-client.md`
  - [x] #82 ADR: package placement for the 3D client (Option A — new workspace `packages/web-3d`)
  - [x] #83 Upgrade the workspace to React 19 (for React Three Fiber v9)
  - [x] #84 Scaffold the 3D client workspace
  - [x] #85 Export shared modules from `@datacenter-tycoon/web`
  - [x] #86 CI: build, test and audit the 3D workspace on PRs
  - [x] #87 Spike: empty scene, camera and HUD overlay at 60 fps on a phone (automatable part done; phone fps **needs real-device verification**)
- [x] **Phase 2 — Rendering core: scene controller, camera, loading, scenes** ([#88](https://github.com/championswimmer/datacenter-tycoon/issues/88))
  - [x] #89 `SceneController`: imperative scene host behind a thin React wrapper
  - [x] #90 Renderer factory: WebGL2, colour management, pixel-ratio cap
  - [x] #91 Camera rig: near-isometric perspective with 90° rotation steps
  - [x] #92 Desktop controls: mouse drag, wheel zoom, Q/E rotate, WASD pan
  - [x] #93 Touch controls: one-finger pan, pinch zoom, two-finger rotate snap
  - [x] #94 Persist camera preferences in localStorage
  - [x] #95 Asset loading: GLTF + Meshopt + KTX2, cache, progress, disposal
  - [x] #96 Scene switching: world ↔ district ↔ hall transitions and routes
- [x] **Phase 3 — Sim → scene bridge: RenderModel, SceneSync, interpolation** ([#97](https://github.com/championswimmer/datacenter-tycoon/issues/97))
  - [x] #98 `RenderModel`: pure projection from `GameState` to render data
  - [x] #99 `SceneSync`: `InstancedMesh` slot allocator keyed by entity id
  - [x] #100 Leak guard (counting approach; the true `renderer.info` check landed with #156): no geometry or material growth across 1k ticks
  - [x] #101 Cosmetic interpolation with `tickFraction`
  - [x] #102 Benchmark `tick()` at 1k / 5k / 10k racks and decide on a Web Worker
- [x] **Phase 4 — Procedural geometry and asset pipeline** ([#103](https://github.com/championswimmer/datacenter-tycoon/issues/103))
  - [x] #104 Renderer: rack form-factor table (height in U per spec), kept out of `game-logic`
  - [x] #105 Shared palette atlas and material library
  - [x] #106 Parametric rack generator
  - [x] #107 Procedural infrastructure props
    - [x] #108 Solar arrays: tiled instanced panels
    - [x] #109 Cooling towers and dry coolers: lathe geometry
    - [x] #110 Generators, substation and transformer yard
    - [x] #111 Power lines and poles: catenary tubes
    - [x] #112 Roads, sidewalks, parking and fences: tile set
    - [x] #113 Hall equipment: CRAC/CRAH units, PDUs, network racks, raised floor tiles
  - [x] #114 Datacenter building shells per tier, reacting to upgrades
    - [x] #115 Garage datacenter shell
    - [x] #116 Warehouse datacenter shell
    - [x] #117 Hyperscale campus shell
  - [x] #118 Upgrade visuals mapped from canonical upgrade views
  - [x] #119 Source and recolour CC0 kits; keep a licences file
  - [x] #120 Asset build pipeline: Blender bpy export + gltf-transform in CI
  - [x] #121 Workers and vehicles: low-poly, instanced
  - [x] #122 Credits screen for CC-BY assets
- [x] **Phase 5 — World map scene (the 8 catalog regions)** ([#123](https://github.com/championswimmer/datacenter-tycoon/issues/123))
  - [x] #124 Low-poly world mesh from Natural Earth (public domain)
  - [x] #125 Region sites: city landmarks, pins and owned datacenters
  - [x] #126 Region data overlays: power cost, wages, tax, remaining pools
  - [x] #127 Region selection → `RegionPanel` and build-datacenter flow
  - [x] #128 Contract region-affinity hints on the map
- [x] **Phase 6 — City district scene (per-region campus view)** ([#129](https://github.com/championswimmer/datacenter-tycoon/issues/129))
  - [x] #130 Deterministic district generator: `hash(seed, regionId)` → tile grid
  - [x] #131 Campus lots: placing the player's datacenters in a district
  - [x] #132 Infrastructure links: grid feed, on-site generation, regional fiber
  - [x] #133 Ambient district life: traffic, cooling-tower steam (birds: optional, not built)
- [x] **Phase 7 — Datacenter hall scene (cut-away interior)** ([#134](https://github.com/championswimmer/datacenter-tycoon/issues/134))
  - [x] #135 Hall floor layout from `DatacenterGrid`
  - [x] #136 Racks from placements: instanced by height class
  - [x] #137 Cutaway: roof fade, wall dithering and clipping as the camera nears
  - [x] #138 Maintenance staff in the hall
  - [x] #139 Info overlays: power, thermal, network, health
- [x] **Phase 8 — Interaction and HUD** ([#140](https://github.com/championswimmer/datacenter-tycoon/issues/140))
  - [x] #141 Picking: ground-plane ray → grid cell → entity
  - [x] #142 Place racks: ghost preview on legal slots
  - [x] #143 Move racks using `listRackMoveTargets`
  - [x] #144 HUD overlay: reuse the React dialogs over the canvas
  - [x] #145 In-world labels for regions, datacenters and alerts
  - [x] #146 Audio hooks for 3D events
  - [x] #147 Onboarding and tutorial adapted to the 3D scenes
- [~] **Phase 9 — The look: lighting, post-processing, materials** ([#148](https://github.com/championswimmer/datacenter-tycoon/issues/148)) — implemented and screenshot-verified headless (district + hall, day/night, all tiers); real-device items below
  - [x] #149 Lighting: hemisphere + one fitted, texel-snapped directional sun (soft PCF) + `withShadowFlags`/`applyShadowFlags` helper. Contact shadows deliberately skipped: N8AO (medium/high) gives contact darkening and the low tier relies on the sun shadow.
  - [x] #150 Post-processing chain: N8AO (perspective only), tilt-shift (high), LED-only bloom, generated LUT, Neutral tone mapping, SMAA. Deviation: Khronos **Neutral** instead of AgX (AgX washed the flat palette out); LUT runs after tone mapping. *Needs real-device verification:* the < 4 ms desktop GPU cost cannot be measured headless.
  - [x] #151 Fake glass material for hall walls (fresnel + sky-gradient reflection + night window glow; opacity 0.28, no depth write, chained after the cutaway patch)
  - [x] #152 Day and night cycle tied to the game calendar (cosmetic day = 120 game days, season from `tickToGameDate`, held while paused, switchable, night is a bright blue hour). Street lights do not exist in the district yet; the glow uniform is ready for them.
    - Follow-up (user feedback, 2026-12-21): the cycle runs in the **region view only**. The world map is a fixed daylight (`WORLD_SKY`: the whole world is never day or night at once) and the datacenter hall is constant indoor lighting (`INDOOR_SKY`, near-overhead neutral key light, no night glow). Hall visual baselines regenerated.
  - [x] #153 Quality tiers with `PerformanceMonitor` (DPR ladder first, then tier steps, idle-frame guard, oscillation ceiling) and a settings UI (gear, bottom-left). *Needs real-device verification:* phone auto-stepping behaviour.
  - [x] #154 Sunny UI theme (`theme/sunny.css`, `.web3d-theme`, Fredoka + Nunito OFL via `@fontsource-variable`, AA contrast audited by `sunny.test.ts`, 44 px targets). *Needs real-device verification:* contrast on real screens. The shared start screen / leaderboard / upgrade review / log footer / alert toast are tokenised (`--start-*` etc., night defaults) and sunny in 3D (QA pass, 2026-12-20).
- [~] **Phase 10 — Performance, testing and release** ([#155](https://github.com/championswimmer/datacenter-tycoon/issues/155))
  - [x] #156 Perf budget script: draw calls, triangles and memory at 1k / 5k racks
  - [x] #157 Bundle and download budget: lazy 3D chunk, assets under 8 MB initial
  - [x] #158 Playwright visual regression with a fixed seed and camera
  - [ ] #159 Real-device test matrix — table and manual script written; every cell *pending real-device verification*
  - [x] #160 Accessibility: keyboard selection fallback and reduced motion
  - [x] #161 Deploy the 3D client and decide the 2D ↔ 3D entry
  - [x] #162 Docs: package `AGENTS.md`, README and root layout updates

## Overview

Datacenter Tycoon's 2D web client (`packages/web`) is a neon control-center UI. This plan adds a second client that
renders the same game as a cozy, sunny, low-poly isometric 3D world — world map → city district → datacenter hall —
in the spirit of the cover art (`assets/images/game-banner-001.jpg`). The 3D client is a **render and input layer
only**: every rule, derived gameplay answer and number still comes from `@datacenter-tycoon/game-logic` (directly, or
through the store/selectors exported by `@datacenter-tycoon/web`). Cosmetic procedural content (district layout, trees,
traffic) derives from `hash(seed, …)` in the client and never enters `GameState`.

## Architecture

```mermaid
flowchart LR
    GL["@datacenter-tycoon/game-logic\n(types, reduce, tick, queries)"] --> WEB["@datacenter-tycoon/web\n(store, selectors, persist, online, audio, dialogs)"]
    GL --> W3D["@datacenter-tycoon/web-3d"]
    WEB -- "package exports (source)" --> W3D
    subgraph W3D_INNER[web-3d]
        APP["App + HUD overlay\n(shared dialogs, pointer-events)"]
        RM["RenderModel (pure)\nGameState → render data"]
        SYNC["SceneSync\n(InstancedMesh slot allocator)"]
        SC["SceneController (imperative three.js)"]
        R3F["R3F Canvas frameloop=demand\n(thin React wrapper)"]
        APP --> R3F --> SC
        RM --> SYNC --> SC
    end
    W3D --> W3D_INNER
```

Key decisions:

- **Imperative scene, thin React.** Thousands of racks must never become React nodes. A `SceneController` (plain
  TypeScript) owns the scene graphs; React mounts it once. `SceneSync` applies `RenderModel` diffs to `InstancedMesh`
  slots (id → slot map + free list).
- **`frameloop="demand"`**: render only on state change, camera move or active animation (`invalidate()`).
- **One shared palette material** (small gradient atlas) so everything batches; geometry generated in code unless a CC0
  kit is clearly cheaper.
- **Renderer-only data stays in the client** (e.g. the rack form-factor table `heightU`); no change to `game-logic`
  types or the goja bundle.
- **Quality tiers** (low/medium/high) gate AO, tilt-shift, shadows, bloom, ambient life and DPR; phones start low.

### ADR summary — package placement (#82)

**Decision: Option A — a new workspace `packages/web-3d` (`@datacenter-tycoon/web-3d`)** that imports the store,
selectors, persistence, online sync and dialogs from `@datacenter-tycoon/web` through package `exports` (never relative
cross-package paths). The full record lives in [`packages/web-3d/AGENTS.md`](../../packages/web-3d/AGENTS.md).

Why not Option B (lazy route inside `packages/web`, the removed #76 attempt): it couples three.js, R3F and the 3D
theme to the 2D client's bundle budgets (`perf:budgets`: 150 KB gzip JS) and its "neon, no engine baggage" ADR, and it
let 3D code sprawl into `Shell`, `TopBar` and `StartScreen`.

### Lessons from the removed attempts (plans 053 and 054, commit `7cbb026`)

- 053 built a **Canvas 2D** pseudo-3D engine (painter's algorithm, ~10k lines in `engine/*`, `ui/viewport/*`,
  `ui/hud/*`) — heavy to maintain, hand-rolled projection/picking/depth sorting, no GPU instancing, no real shadows or
  post-processing. This plan uses real WebGL via three.js instead.
- 054 **merged the 3D client into `packages/web`** (`/2d` + `/3d` routes, `viewModePreference`, switch buttons wired
  through `Shell`/`TopBar`/`StartScreen`, a Vite plugin copying `index.html` to `2d/`, `3d/`, `404.html`). That touched
  many 2D files and made the two clients hard to evolve independently; it was removed in `7cbb026` (49 files, -10k
  lines). Lessons: keep the 3D client's code out of `packages/web`; keep 2D UI changes to the minimum needed for
  exports; decide the 2D ↔ 3D entry point deliberately at the end (#161) rather than weaving it through 2D components.
- Both plans were big-bang single-PR efforts. This plan is issue-per-step with an early spike (#87) to prove the stack.
- What worked and is kept: reusing store/selectors/persistence/online/audio/dialogs instead of reimplementing them,
  and extending `audit:query-boundary` to cover the 3D package.
- 054's GitHub Pages SPA trick (copying `index.html` per route) is unnecessary for a hash-routed app; #96 uses hash routes
  consistent with `hashRouter.ts`.

## Phase 1 — Foundations and workspace

**Goal**: package, toolchain, CI and planning artefacts; an empty scene renders with the existing HUD on top.

### Step 1.1 — #81 Plan

- File: `.agents/plans/055-3d-isometric-client.md`, `.agents/plans/README.md`
- Acceptance: plan exists, is indexed, checklist matches the issue tree.

### Step 1.2 — #82 ADR

- File: `packages/web-3d/AGENTS.md`
- Acceptance: decision recorded (see ADR summary above).

### Step 1.3 — #83 React 19

- Files: `package.json` of web (+ lockfile), web-3d.
- Acceptance: `typecheck`, `test`, `build`, `perf:budgets` (web) pass on React 19; R3F `9.x` and drei `10.x` pinned exactly.

### Step 1.4 — #84 Scaffold

- Files: `packages/web-3d/**`, root `package.json` (`build:web3d`, `dev:web3d`, `test:web3d`, workspaces).
- Acceptance: `npm run build`, `typecheck`, `test` pass at the root with the new package.

### Step 1.5 — #85 Exports from `@datacenter-tycoon/web`

- Files: `packages/web/package.json`, any provider shims needed so dialogs render without `Shell`.
- Acceptance: web-3d imports store/selectors/persist/online/dialogs by package name.

### Step 1.6 — #86 CI

- Files: `.github/workflows/pr-tests.yml` (verify), root `package.json` `audit:query-boundary`.
- Acceptance: planted `dc.spec.powerCapacityKw` read in web-3d fails the audit.

### Step 1.7 — #87 Spike

- Files: `packages/web-3d/src/**`.
- Acceptance: `Canvas frameloop="demand"`, ground grid, minimal near-isometric camera (replaced by #91), 5,000 boxes in one
  `InstancedMesh`, `TopBar` overlaid; lazy chunk size recorded below; phone fps recorded as needs real-device verification.

Results are in the "Spike results (#87)" table below. Run on a phone with `?stats=1` (on-demand) and `?bench=1`
(every frame, orbiting camera) to fill in the device rows.

## Phase 2 — Rendering core

**Goal**: renderer setup, camera rig, input, asset loading and scene switching used by all scenes.

Steps are issues #89–#96 (see checklist). Acceptance for the phase: React re-renders never recreate three.js objects, a
mount/unmount cycle returns `renderer.info.memory` to baseline, camera never shows outside bounds, and scene transitions
take under 1 s with deep-linkable hash routes.

All of it lives in `packages/web-3d/src/engine/` (layout and decisions in `packages/web-3d/AGENTS.md`). Decisions recorded
there: AgX tone mapping + `PCFShadowMap` (PCFSoft was removed in three 0.187), DPR cap 2/1.5 with an adaptive hook,
camera yaw = 45° + k·90°, Basis transcoder emitted by Vite as a same-origin hashed asset, controls help as a HUD
disclosure (the shared `TutorialModal` takes no step props; #147 may fold the controls into it).

Verified in headless Chrome (software GL, `?debug=1`): `renderer.info.memory` identical after 6 district round trips,
transition world→district 747 ms, context loss + restore recovers in place, `touch-action: none` on the canvas, back/forward
between scenes restores each scene's yaw/zoom. **Needs real-device verification**: iOS Safari context-loss recovery,
touch gestures (pinch/twist feel and thresholds), mid-range phone transition smoothness.

## Phase 3 — Sim → scene bridge

**Goal**: turn immutable `GameState` snapshots into efficient scene updates without duplicating rules.

Steps are issues #98–#102. Acceptance: `RenderModel` has ≥ 90 % coverage and no `dc.spec.*` capacity reads; 5k racks in at
most 20 draw calls; no geometry/texture growth across 1k ticks; the Worker decision is recorded with numbers.

### Step 3.1 — #98 RenderModel (done)

- Files: `packages/web-3d/src/model/{types,renderModel,equality,index}.ts` (+ tests and snapshots),
  `packages/web-3d/src/testing/gameStates.ts` (state builders over public `newGame`/`reduce` only).
- `projectRenderModel(state, prev?)` → `{ tick, subtick, regions, datacenters, racks, buildings, overlays, racksByDatacenter }`,
  all `Map`s keyed by stable ids. `prev` only preserves object identities; the values are identical to a fresh projection
  (tested). Overlay intensities are normalised 0–1 (`power`, `thermal`, `network`, `health`) per rack, datacenter and region.
- Every gameplay number comes from game-logic queries: `summarizeDatacenterUpgradeViewFromState` (effective infrastructure,
  upgrade ladder levels, upgrade opex), `selectDatacenterMaintenanceStaffingViewFromState`,
  `summarizeDatacenterRackMaintenanceViewsFromState`, `summarizeAllRegionFabricViewsFromState`, `datacenterUsage`,
  `regionIdsForContractAffinity` and the rack activity allocation (`datacenterRackActivityView` +
  `summarizeRackActivity`, the exact functions behind `selectDatacenterRackActivityViewFromState` /
  `selectDatacenterRackPowerSummaryFromState`; the per-state selectors rescan all contracts per datacenter, so demand is
  built once per projection — tests assert equality with the selectors). No `dc.spec.*` capacity reads (audit passes).
- **Memoisation finding**: the sim does **not** share `Datacenter` references — `advanceSubtick` re-spreads every
  datacenter and `placements` array each subtick — but it keeps unchanged `RackPlacement` objects, and reducer commands
  (`PlaceRack`, `RemoveRack`, …) share untouched datacenters. The memo therefore compares placements element-wise
  (`===`) plus spec/upgrades/staff/region/tick/demand, and the expensive activity allocation is keyed only by what it
  depends on (placement order, spec, repairing flag, demand), so a repair ticking forward does not re-run it. Verified by
  tests ("the sim and commands share structure…", "reuses every datacenter, rack and map across an idle subtick").
- Fixtures: `@datacenter-tycoon/game-logic/perf/fixtures` is now a package subpath export (dist + a Vite alias in
  `vite.config.ts`); no runtime change to game-logic, goja bundle untouched.
- Coverage thresholds (≥ 90 % statements/branches/functions/lines) are configured for `src/model/**` and `src/sync/**`.

### Step 3.2 — #99 SceneSync (done)

- Files: `packages/web-3d/src/sync/{slotAllocator,instancedMeshSync,rackSceneSync,resourceTracker,index}.ts`.
- `InstancedSlotAllocator<K>`: id → slot map, dense slots (`[0,count)`), remove = swap-with-last (the free list is the tail
  `[count, capacity)`), capacity grows/trims in chunks with hysteresis.
- `InstancedMeshSync<K>`: one growable `InstancedMesh` behind a stable `Group`; growth recreates the mesh (old one
  disposed). Writes are compared (float32-rounded) against the buffer, so only real changes mark `instanceMatrix` /
  `instanceColor` / custom `InstancedBufferAttribute`s dirty, with a merged `addUpdateRange`. `flush()` sets `count` and
  recomputes the bounding sphere only when matrices changed. Custom attributes live on a derived geometry, so the
  injected (shared) geometry is never mutated.
- `RackSceneSync`: diffs `RenderModel.racksByDatacenter` by array identity then rack identity into one mesh per class
  (`classify`, normally the height class from #104). Geometry/material/placement/colour are injected. 5,000 racks over
  4 classes = 4 draw calls (test asserts ≤ 20).
- **API for the parallel agents**: `new RackSceneSync({ classify, createGeometry, createMaterial, placement, color?, attributes?,
  writeAttributes?, scope?, tracker? })`; add `sync.object` to the scene; call `sync.apply(renderModel)` after each
  `projectRenderModel(state, prevModel)`; the return value says whether to `invalidate()`; `sync.dispose()` on unmount.

### Step 3.3 — #100 Leak guard (done, counting approach)

- File: `packages/web-3d/src/sync/leakGuard.test.ts` (+ `resourceTracker.ts`). 1,000 `Tick` actions through the real store
  (`createGameStore`) with racks built and demolished every tick; after each dispatch it runs
  `projectRenderModel` + `RackSceneSync.apply` and asserts: reachable geometry/material/texture/mesh counts are flat after
  warm-up, no tracked resource is live-but-unreachable, and no shared resource is created after warm-up. Mutation-checked
  (not disposing the old mesh on growth, or creating a geometry per class, fails the test).
- Real headless GL is not available in the CI Node job, so `renderer.info.memory` is **not** asserted here; the Playwright
  job (#156) added the true `renderer.info.memory.geometries/textures` check.

### Step 3.4 — #101 Cosmetic interpolation (done)

- Files: `packages/web-3d/src/sync/{animationClock,cosmeticMotion,tickFractionSource}.ts`; `packages/web/src/store/tickFractionStore.ts`
  gained non-React `getTickFraction()` / `subscribeTickFraction()` (the hook is unchanged and now built on them; tested).
- `AnimationClock({ source })`: `setSim(state.game)` on each store change, `frameAt(nowMs)` once per frame →
  `{ animationTime, deltaTime, tickFraction, speed, paused }`. `animationTime` advances at the 1×/2×/3× multiplier and is
  **frozen while paused**; `tickFraction` is the store's per-day fraction while running and the *last running value* while
  paused (the tick driver itself reports 0 when paused, which would snap eased motion back to the start of the day).
  Frame gaps are clamped (tab sleep). `onFractionChange(cb)` lets the scene `invalidate()` only while running.
- `cosmeticMotion.ts`: `PositionTween` (retarget on each sim snapshot, sample with the tick fraction), `phase`, `pingPong`,
  `blink`, `lerpAngle`, `phaseOffsetForId`. Gameplay numbers (cash, capacity, power, health, counts) are never
  interpolated; the clock is presentation-only (documented and tested not to touch state).

### Step 3.5 — #102 Benchmark and Web Worker decision (done: **no Worker**)

- Script: `packages/web-3d/scripts/bench-tick.ts` (`npm run bench:tick -w @datacenter-tycoon/web-3d [-- --json --racks=5000 --scenario=healthy-start]`,
  needs `npm run build:logic`; typechecked via `scripts/tsconfig.json`). There is no 1k/5k/10k harness in `game-logic/src/perf`
  (its profiles top out at ~2k racks), so the script builds fixtures with `createCustomPerformanceFixture` (125 racks per
  hyperscale datacenter × 8/40/80 datacenters).
- What the web client actually dispatches is **one `Subtick` (one game day) per step** — the tick driver never emits the
  monthly `Tick` action — so the day step is the unit that matters; the monthly-settle day (every 30th) and a whole-month
  `tick()` are reported for completeness.
- Numbers (Node 26.15, one dev machine, 60 chained daily subticks, mean / p95, ms; `repair-heavy` = fixture default with a
  fifth of racks repairing; `healthy-start` = none repairing at the start):

  | racks | day subtick | monthly-settle day | `tick()` (30 days) | `projectRenderModel` cold | …incremental | `RackSceneSync.apply` cold | …incremental | frame total (sim + project + sync) |
  |---|---|---|---|---|---|---|---|---|
  | 1k repair-heavy | 0.16 / 0.41 | 1.4 | 2.8 | 1.3 | 0.76 / 1.8 | 3.8 | 0.13 | 1.1 / 3.2 |
  | 5k repair-heavy | 0.41 / 0.68 | 2.9 | 9.0 | 4.9 | 3.04 / 6.0 | 10.9 | 0.39 | 3.9 / 8.3 |
  | 10k repair-heavy | 0.64 / 0.86 | 3.9 | 17.7 | 6.9 | 5.30 / 8.7 | 13.1 | 0.83 | 6.9 / 14.1 |
  | 1k healthy-start | 0.08 / 0.12 | 0.5 | 1.7 | 0.7 | 0.45 / 0.7 | 1.7 | 0.10 | 0.6 / 1.1 |
  | 5k healthy-start | 0.33 / 0.42 | 1.7 | 8.5 | 3.0 | 2.04 / 2.9 | 6.3 | 0.29 | 2.7 / 3.5 |
  | 10k healthy-start | 0.71 / 1.03 | 8.8 | 17.4 | 8.2 | 5.19 / 6.9 | 12.3 | 0.68 | 6.8 / 8.1 |

  Run-to-run noise is roughly ±30 % (GC, JIT); three separate runs put the 5k day step at 0.33–0.44 ms mean, the 5k
  monthly-settle day at 1.7–2.9 ms and the 10k monthly-settle day at 3.5–8.8 ms.

- **Decision: no Web Worker.** The day step is 0.4 ms mean / ≤ 1.1 ms p95 at 5k racks (threshold: ~4 ms) and ~0.8 ms at
  10k; only the monthly-settle day reaches ~2–3 ms at 5k (up to ~4–9 ms at 10k; once per 30 days, i.e. once every 10 s at 1× speed). A Worker would
  have to ship state out: `structuredClone(state)` alone costs 1.3 / 5.6 / 10.5 ms at 1k / 5k / 10k racks (14× the sim step
  at 5k), so full snapshots would be *slower* than computing in place, and id-keyed patches are a large engineering cost
  for no measured win. The costly part of the bridge is `projectRenderModel` (≈ 2–3 ms mean at 5k, with ~5 ms p95 when many racks are repairing),
  not `tick()`; it is already incremental (per-datacenter and per-rack memo, roughly 30–45 % cheaper than cold).
- Mitigations to keep hitches away (for #89 `SceneController`): project + sync **at most once per animation frame**
  (coalesce the up-to-8 subticks the driver may dispatch on catch-up), and never on the first paint path.
- **Needs real-device verification (#159):** the numbers above are desktop-class; a mid-range phone is ~3–5× slower, which
  would put a 5k-rack projection at ~10–15 ms. Re-run `bench:tick` conditions there and revisit (options: further memoise
  the per-datacenter infrastructure views, throttle projection to the camera's visible datacenter, or the id-patch Worker).

## Phase 4 — Procedural geometry and asset pipeline

**Goal**: every mesh in the game, generated in code or sourced from free kits, sharing one palette material.

Steps are issues #104–#122. Acceptance: every spec in `RACK_CATALOG` has a renderer-side form factor (enforced by a test),
every shipped model has a recorded source and licence, one command rebuilds assets and CI enforces the size budget.

Implementation notes (all in `packages/web-3d/src/render/`, barrel `index.ts`; pure builders, shared palette materials, Vitest tests next to each file):

- **#104** `rackFormFactor.ts` — explicit `RACK_FORM_FACTORS` (12/24/42/48U + width class) for all 16 catalog specs, test fails on a missing/stale entry; `getRackFormFactor` falls back by kind+tier, then by spec-id pattern, then 42U. No `game-logic` change.
- **#105** `palette.ts` (16×16 code-generated `DataTexture`, ~76 named swatches, `swatchUv`/`paintGeometry`), `materials.ts` (shared Lambert / double-sided / unlit emissive / placeholder glass + `MaterialRegistry`, `countDrawCallsByMaterial`, `usesOnlyRegisteredMaterials`).
- **#106** `rack.ts` — one shared geometry per height class (≤ 200 tris), `createRackInstancedMesh(heightClass, capacity)` (wrapper geometry shares vertex buffers; per-instance attributes `rackPhase`, `rackHealth`, `overlayColor`, `overlayMix`, plus `instanceColor` = LED colour only), shared `rack` material with an `onBeforeCompile` patch (time uniform → blink, no per-frame CPU work). `setRackTime`, `setRackInstance`, `setRackOverlay` are the SceneSync/overlay entry points. `SceneSync` owns `mesh.count`.
- **#107–#113** props: `solar.ts`, `cooling.ts`, `power.ts`, `powerLines.ts`, `roads.ts` (bit-mask tile chooser + `assembleRoadGrid`, ≤ 5 draw calls), `hallEquipment.ts`. Every builder takes the *effective* type/capacity as a plain param.
- **#114–#118** `shellModules.ts` / `shells.ts` (`buildShell({style, rows, positionsPerRow})`: separate `roof` child, per-side `walls.*`, `interior`/`footprint`/`bounds`) and `attachments.ts` (`planAttachments` pure plan + `buildUpgradeAttachments`). Wall/sign text uses a geometry pixel font (`signText.ts`), no textures. Solar share of on-site generation (`solarKw` default = ½ `onsiteGenerationKw`) is a visual convention the scene epic can override.
- **#119** all models are code-generated (`trees.ts`, `cityBuildings.ts`, `vehicles.ts`, `workers.ts`); no third-party kit shipped. `assets/credits.json` is the source of truth, `assets/LICENSES.md` is generated from it.
- **#120** `packages/web-3d/scripts/assets/` — `check-size.mjs` (`npm run assets:check`, 8 MiB, also a unit test and a PR-workflow step), `optimize.mjs` (gltf-transform via `npx`, no-op without `assets-src/`), `export_blend.py` template, `generate-licenses.mjs`. `@gltf-transform/cli` is intentionally not a dependency (native encoders).
- **#121** `workers.ts` (limb swing, bob and ping-pong patrol in the vertex shader from a time uniform + `workerPhase`/`patrol` instance attributes) and `vehicles.ts` (`splinePose`, `createVehicleFleet`); 300 workers + 100 vehicles = 8 draw calls (tested ≤ 10).
- **#122** `src/ui/credits/` (`credits.ts`, `CreditsPanel`), reads `assets/credits.json`; CC-BY entries are always listed with author + licence link.
- `gallery.ts` — `buildGallery()` lays out every builder in labelled rows for the visual-regression epic (#158).

Verification: the rack/worker shader patches and all gallery sections were rendered once in headless Chrome (SwiftShader) with
no shader/compile errors (screenshots reviewed by eye); **needs real-device verification** on phones (WebGL2 precision, blink look).
Open for later epics: the rack `onBeforeCompile` patch relies on three's Lambert chunk names (a test fails loudly if three changes them);
the placeholder glass is replaced by the fake-glass shader in #151; roof/wall cutaway (#137) will drive `shell.roof` / `shell.walls.*`.

## Phase 5 — World map scene

**Goal**: a stylised low-poly world showing the 8 fixed catalog regions (no invented regions).

Steps are issues #124–#128. Acceptance: a datacenter can be built entirely from the 3D world map; overlay values match `RegionTable`.

Implementation notes (done):

- **#124 World mesh**: `npm run world:build -w @datacenter-tycoon/web-3d` (`scripts/world/`) turns Natural Earth 110m land (`world-atlas` + `topojson-client`,
  ISC packages over public-domain data, dev dependencies only) into `public/models/world.glb` (≈216 kB, committed, drift-checked by a unit test):
  Douglas–Peucker simplification, earcut triangulation (three `ShapeUtils`), conforming refinement so biome patches read, extruded walls from boundary
  edges, shallow-water and foam rings, a flat map with a 4-unit corner droop (`worldCurve`). Projection = the 2D SVG's plate carrée (1000×500 px);
  a Gaussian-RBF warp (`scripts/world/warp.ts`) pins the eight real cities exactly onto `Region.coordinates`, because the 2D pins are hand placed a few degrees
  off. Biomes (desert, tundra, tropics, boreal, mountains, snow) are encoded as palette swatches; the runtime reads them back to scatter instanced trees and
  peaks (`scenes/world/decor.ts`, hash-seeded, never in GameState). One draw call for the land, ≤ 4 for decor.
- **#125 Sites**: per region a plinth, a merged city cluster (`render/cityBuildings`) + landmark (`landmarks.ts`), a pin and one small flagged building per owned
  datacenter (`markers.ts`, up to 8). Region labels use the pooled label layer (`labels/`, `worldLabelSpecs.ts`: code · city · owned DC count · overlay value).
- **#126 Overlays**: `overlayModes.ts` (power cost, wage, tax, remaining power / staff) normalises across regions into a 5-step good→bad ramp; plinths are
  tinted via `instanceColor` and extruded (damped in `frame()`); the HUD switcher + legend are `hud/world/OverlaySwitcher.tsx`; values use the `RegionTable` formats.
- **#127 Selection**: `WorldSceneModule.pick()` → `{ kind: "region" }` → `routePick` → `PickActions.selectRegion` → `worldUiStore` → `RegionPanelHost` renders the
  shared `RegionPanel` (+ "Enter district", + `NewDatacenterModal`; after a build the modal's `#/dc/<id>` is replaced by `#/region/<id>`).
- **#128 Hints**: `ContractHints` lists market + active contracts; choosing one (or calling `setHighlightedContract(id)` from any panel) resolves its allowed regions
  from the canonical `affinity` of the contract views (`selectContractAffinityView`) and rings / ticks those regions.
- Needs real-device verification: frame time of the world scene on phones (≈45 draw calls, ≈21 k triangles for land + ocean, ≤ 1.7 k trees).

## Phase 6 — City district scene

**Goal**: each region opens into a sunny district where the player's campuses sit among roads, power plants and trees.

Steps are issues #130–#133. Acceptance: same seed + region ⇒ same district (tested); lots never overlap and are stable across reloads.

**Done** (`packages/web-3d/src/scenes/district/`, HUD panel in `hud/district/`):

- **#130** `generateDistrict(gameSeed, regionId)`: ~55×42 tiles of 8 m, centred on the campus zone (world origin). Road lattice with
  seed-dependent block sizes, a campus zone of three bands (hyperscale / warehouse / garage slots, seed-dependent order), one water
  edge + beach that cuts the roads, a power plant (twin cooling towers, stacks, turbine hall with sign, substation, solar), a fibre
  hub, parks, and city blocks filled by a small wave-function-collapse step (house / shop / office / industrial / plaza / lawn
  with adjacency rules). `RenderModel` now carries `seed` and `game {speed, paused}` for this and the cosmetic clock.
- **#131** `layoutDistrict(district, datacenters)`: (builtAtTick, id) order → lowest-rank free slot of the size class, then larger
  slots, then overflow shelves south of the grid. Lots reserve room for the maximum upgrade attachments (a test checks the shell +
  max attachments fit `LOT_TILES`). Click/tap → `pickDistrict` ray vs lot hit boxes → `#/dc/<id>`; the next free lot shows a
  "BUILD HERE" marker that opens the shared `NewDatacenterModal` (also reachable from the HUD panel). Engine plumbing:
  `SceneContext.select/getCamera/navigate`, optional per-frame `SceneModule.frame()`.
- **#132** `planInfrastructureLinks` maps canonical views to visuals: a grid feed (road-routed power line, shared stretches built
  once) per datacenter with `gridImportKw > 0`; generator sets / solar tables from effective on-site generation (solar field is
  visually capped per tier); fibre links between consecutive `fabric.memberDcIds` plus first member → hub, only while the fabric
  is active. Tests cover the mapping.
- **#133** GPU traffic (vehicles on rounded-rectangle road loops computed in the vertex shader, one draw per vehicle kind) and
  instanced billboard steam above cooling towers. Driven by `AnimationClock` (frozen while paused), skipped when the camera
  does not see them and when `districtQuality.set("low")` (hook for #153). Birds were optional and are not built.

## Phase 7 — Datacenter hall scene

**Goal**: cut-away interior with racks at real heights, support equipment, staff and info overlays.

Steps are issues #135–#139. Acceptance: rack visuals match the 2D floor view slot for slot; overlay values match `PowerView`.

Implementation notes (all in `packages/web-3d/src/scenes/hall/`, HUD in `src/hud/hall/`):

- **#135** `hallLayout.ts`: pure `hallSlotPosition(dc, row, position)` / inverse `hallCellAt(dc, x, z)` (shared with picking #141), `hallRackFacing/Yaw` (odd rows face +Z → alternating cold/hot aisles), `hallFloorZone`, `hallBounds` (camera limits fitted to the grid). `hallFloor.ts`: 0.6 m raised-floor tiles (perforated checkerboard in cold aisles) + one pad per slot (empty slots read as floor tiles), 3 instanced draw calls, tinted via `instanceColor`. `hallEquipment.ts`: CRAC/CRAH/CDU, PDUs and network racks along the north/west walls from the *effective* `RenderDatacenter.infrastructure` + network upgrade level (3 instanced draw calls). The shell comes from `buildShell` (district extras are dropped). `engine/sceneModule.ts` gained optional `SceneContext.getModel()` / `wake()` so a scene can fit its bounds in `mount` and be re-woken when animation resumes.
- **#136** `hallRacks.ts`: `RackSceneSync` classified by form-factor `heightU:widthClass`, `getRackGeometry` + the shared rack material (geometry now tagged `userData.shared`; `RackSceneSync.dispose` skips shared resources), LED colour by kind, `rackPhase/rackHealth/overlay*` instance attributes, repairing → shader amber pulse + instanced beacon + technician (workers gained an optional `ry`), drop-in animation (`PositionTween`, real time so a paused game finishes it; never on the first snapshot).
- **#137** `hallCutaway.ts`: opaque patched Lambert materials with Bayer-dithered `discard`. Camera-facing walls are cut to a 0.95 m sill (facing computed in the shader from `viewMatrix`, so it follows the rig yaw every frame and works for perspective and orthographic); the roof dithers away by camera distance (visible only when zoomed fully out). Pure mirrors of the GLSL are unit-tested.
- **#138** `hallStaff.ts`: walkers = `staffing.maintenanceStaff` (from `selectDatacenterMaintenanceStaffingViewFromState` via the RenderModel), patrolling aisles with the shader walk cycle; technicians (one per repairing rack) are counted separately. Clock: `AnimationClock` fed by the tick-fraction store; animation counts as running while fraction updates keep arriving (frozen when paused).
- **#139** `hallOverlay.ts` + `hallOverlayStore.ts` + `hud/hall/HallOverlaySwitcher`: modes none/power/thermal/network/health recolour racks (`overlayColor`/`overlayMix`) and floor tiles/pads (`instanceColor`) only — tested to add no draw calls or geometries. Values are `RenderModel.overlays.racks`; the legend readout uses the same selectors as the 2D PowerView.

Verification: headless Chrome (SwiftShader) screenshots of the hall in all overlay modes, rotated yaw, orthographic and zoomed out (roof dithers in); draw calls identical in every overlay mode (28 for a 26-rack warehouse). **Needs real-device verification**: dither look at high DPR / on phones, performance with a 200-rack hyperscale hall.

## Phase 8 — Interaction and HUD

**Goal**: a full build loop in 3D, reusing the React dialogs as an overlay.

Steps are issues #141–#147. Acceptance: every 2D management action is reachable from 3D; placing a rack in 3D yields the same state as 2D.

**Status (2026-12-20, branch `feat/web-3d-interaction`)**: #141–#147 implemented. Verified end to end in headless Chrome (SwiftShader): `packages/web-3d/e2e/*.e2e.mjs` (manual scripts, see its README) — new game → 3D tutorial → district → click the BUILD HERE lot → build → hall → hover/click empty slots → hover cards (green / red ghost) → place racks → inspector → accept a contract (Active 1) → two datacenters → labels vs HUD overlap → "Move on map" → only the legal campus highlighted, illegal click explains why → `MoveRackModal`; plus a 390×844 touch run (bottom sheets, tap-to-place).

- **#141 Picking** (`src/interaction/hallPicking.ts`, `routePick.ts`, `interactionController.ts`): hall = sequential horizontal-plane intersections + `hallCellAt` (no per-rack work; 5k racks < 0.5 ms in a unit test), district = existing lot hitboxes. Scenes expose `SceneModule.pick(ndcX, ndcY, camera)`; routing is in `routePick`. Hover (rAF-throttled, desktop only) + selection are drawn as pooled thin frames and a translucent ghost (`highlights.ts`, plan in `highlightPlan.ts`). No pmndrs `Outline` (would fight the EffectComposer of #150): `planHighlights` marks `role: "selection"` frames so #150 can attach `Outline` to them. No ID-colour pass (documented in `hallPicking.ts`).
- **#142 Place racks**: empty slot → `PlacementPanel` hosting the shared `RackPicker` (new optional `onPreviewSpec`); legality + reasons from `canPlaceRack` (`placement.ts`), ghost green/red; the click dispatches the same `PlaceRack` command as 2D (parity test `hud/build-loop.test.tsx`).
- **#143 Move racks**: inspector → "Move…" (shared `MoveRackModal`) or "Move on map" (district highlights only `selectRackMoveTargets` results; illegal clicks say why). Same `MoveRack` command.
- **#144 HUD**: `.hud` is `pointer-events: none`, panels opt in; camera input ignored while any `[aria-modal=true]` is open (`engine/inputBlock.ts`); shared `DatacenterList`, `ContractsPage`, `FinancesPage`, `LogFeed`, `DatacenterView` shown in `HudDialog` (desktop modal/drawer, phone bottom sheet; follows the real top-bar height via `--hud-top`). `#/contracts|finances|log` open panels (`hudPanels.ts`).
- **#145 Labels** (`src/labels`): pooled DOM (cap 48), re-projected on `engine.frameDone`, rebuilt only when model/route/layout change, clipped around HUD occluders; 2000 labels < 1 ms in a unit test, ~0 ms measured per frame in Chrome. `regionLabels` is ready for the world scene.
- **#146 Audio** (`src/audio`): shared `attachAudioEvents` already covers music/money/contract sounds; added build/failure/repair chimes and an ambient hum scaled by scene, zoom and rack count, honouring the master/sfx/ambient toggles.
- **#147 Tutorial**: `TutorialModal` takes optional `steps`; `hud/tutorial3d.ts` has camera, world, district, hall, first-contract steps and reuses the racks/money steps; the Controls help (`ControlsHelp`) is folded into step 1 and removed. 2D unchanged.

### 2D management action → 3D entry point (audit)

| 2D action | 3D entry point |
|---|---|
| Top bar: cash / revenue / reliability / date | shared `TopBar` (same component) |
| Speed / pause | `TopBar` speed buttons |
| Audio settings, reset game, tutorial `?` | `TopBar` buttons (tutorial opens the 3D steps) |
| Contract-expiry / breach banner | `TopBar` banner → `#/contracts` → Contracts panel |
| Datacenter list | HUD menu 🏢 → `DatacenterList` drawer (clicking a row flies to its hall; also click the campus in the district) |
| Contracts (market / active / history, filters, accept + choose DC) | HUD menu 📋 → `ContractsPage` |
| Finances | HUD menu 💹 → `FinancesPage` |
| Event log | HUD menu 📜 → `LogFeed` drawer |
| Region map / region select | "← World" breadcrumb, `#/map`; world: click a region → `RegionPanel` (Build here / Enter district), labels + data overlays |
| New datacenter | district panel "+ Build datacenter here" or click the BUILD HERE lot → `NewDatacenterModal` |
| Datacenter resources, staffing, upgrades, fabric, power, cooling | hall HUD menu ⚡ Resources (and inspector "Details") → `DatacenterView` |
| Datacenter contracts tab | same dialog, contracts tab |
| Floor view (rack grid, overlays) | the 3D hall + overlay switcher (Normal / Power / Thermal / Network / Health) |
| Place rack | click an empty slot → `RackPicker` (ghost preview) |
| Rack details | click a rack → `RackInspector` |
| Move rack (same or other DC) | inspector → Move… / Move on map |
| Remove rack | inspector → Decommission (confirm) |
| Phone drawers | `HudDialog` bottom sheet + bottom menu row |

### Needs real-device verification

- Touch tap-to-select, tap-to-place and tap on a district lot on a real phone (headless run used Playwright touch emulation only).
- Phone layouts (bottom sheets, bottom menu row, top-bar height) on iOS Safari and Android Chrome; the shared TopBar alert banner can briefly overlap a sheet header on phones.
- Audio: build/failure chimes, hum scaling with zoom, autoplay unlock.
- Label overlap/legibility at real DPR, and label + hover cost on mid-range hardware (SwiftShader timings are not representative).
- Hover latency with a real mouse on a 5k-rack hall (unit test only measures the pick).

## Phase 9 — The look

**Goal**: match the cover art — flat bright colours, warm sun, soft cool shadows, glowing LEDs, slight miniature blur — with tiers for phones.

Steps are issues #149–#154. Acceptance: full post chain < 4 ms on desktop; phones start on low and step up.

## Phase 10 — Performance, testing and release

**Goal**: fast on phones, visually tested in CI, shipped.

Steps are issues #156–#162. Acceptance: perf and bundle budgets enforced in CI, stable Playwright screenshots, the 3D client is live with the 2D client still reachable, saves load in both.

### #156 Perf budgets (`scripts/perf-budgets.ts`, CI job `web3d-perf`)

`npm run perf:budgets -w @datacenter-tycoon/web-3d` builds nothing itself (run `build:logic` + `build:web3d` first), serves `vite preview`, drives headless
Chromium (SwiftShader) through Playwright and reads `gl.info` from the `?debug=1` probe (`window.__web3dProbe.measureFrame()`: draw calls and triangles for exactly one frame).
Fixtures: 1,000 and 5,000 racks (199 racks per hall — the largest hall with free slots — spread over many halls) from `e2e/support/fixtures.ts`.

| Budget | Desktop (high / medium) | Low tier (`?quality=low`) |
|---|---|---|
| Draw calls per frame | ≤ 300 | ≤ 150 |
| Triangles per frame | ≤ 2 M | ≤ 400 k |

Measured 2026-12-20 (all pass): world 62–72 calls / 140–154 k tris; district high 504 k / 565 k tris at 1k / 5k racks; hall ≈ 97 k tris; low-tier district 300 k / 358 k tris
(the low tier stops forest, road and city-building meshes from casting shadows, which halves the shadow pass; `LOW_TIER_NO_CAST_GROUPS`).
Leak check: 5 round trips district → hall → world at medium; geometries, textures and programs in `renderer.info` must not grow after the first (warm-up) trip. Passes.
The script retries a failed scene once, writes `$GITHUB_STEP_SUMMARY` and takes ~100 s.

### #157 Download budget (`scripts/bundle-budgets.mjs`, runs in the CI `test` job)

three.js, R3F, drei, the post chain and the scenes are lazy (`SceneCanvas` chunk); the HUD and start screen no longer import them (three-free modules: `engine/dpr.ts`, `scenes/hall/hallOverlayLegend.ts`,
`render/paletteData.ts`; `entryGraph.test.ts` guards the static import graph). Stable `manualChunks`: `vendor-react` (react, react-dom, scheduler, vite preload helper), `vendor-three`, `vendor-postprocessing`.

| Metric (gzip for text) | Measured | Budget |
|---|---|---|
| Initial download (hard, issue) | 826 kB | **8 MB** |
| Initial download (regression: measured + ~15 %) | 826 kB | 940 kB |
| Initial JS | 158 kB | 175 kB |
| Everything in `dist` (incl. `world.glb`, Basis transcoder) | 1.80 MB | 2.075 MB |
| Largest lazy JS chunk | 290 kB | 335 kB |

Entry JS dropped from 1,284 kB raw to 289 kB. Per-scene asset streaming already exists (`AssetLoader.preload(sceneId, urls)`; the world loads `world.glb` on entry);
all three scenes share the one lazy canvas chunk rather than three chunks, since they share the engine and palette material.

### #158 Visual regression (`e2e/visual/scenes.spec.ts`, CI job `web3d-visual`)

One fixed game (`e2e/support/showcase.ts`: seed 4242, garage + warehouse + hyperscale in us_east, 4 / 26 / 60 racks, paused so the cosmetic clock is frozen),
viewport 1280×800, DSF 1, `?quality=medium&tod=0.5`, `reducedMotion: reduce`. Shots: world, district, hall, hall overlays power / thermal / network / health.
`maxDiffPixelRatio 0.015`, `threshold 0.2`. Baselines are generated in `mcr.microsoft.com/playwright:v1.66.1-jammy` (`npm run test:visual:docker`) and CI runs the same image
(a guard step fails if the installed Playwright version differs from the image tag). A deliberate change (grass swatch recoloured) failed all scene shots at ~22 % of pixels, then was reverted.
When Playwright is upgraded, bump the image tag in `scripts/visual-docker.sh` and `pr-tests.yml` and regenerate the baselines in the same change.

### #159 Real-device test matrix

**Status: pending — needs real-device verification.** Nothing below can be run headless (SwiftShader is a CPU rasteriser; touch/audio/context loss/contrast need hardware).
The automatable parts of these checks run in CI instead: touch is emulated in `e2e/phone.e2e.mjs`, context loss is unit-tested (`ContextLossGuard` in `packages/web-3d/src/engine/rendererFactory.test.ts`) and exercised end to end in headless Chromium (`packages/web-3d/e2e/context-loss.spec.ts`: restore, and the unrecoverable → remount → Reload-prompt path), contrast is audited by `theme/sunny.test.ts`.
The step-by-step script is in [`packages/web-3d/e2e/README.md`](../../packages/web-3d/e2e/README.md#real-device-test-script-manual-15-minutes-per-device). Fill in a row per device (status → `pass` / `fail #issue`, date, tester, fps numbers).

| Device | Browser | fps (world / district / hall) | Touch | Context loss | Contrast | Audio |
|---|---|---|---|---|---|---|
| iPhone, recent (iOS 17+) | Safari | pending | pending | pending | pending | pending |
| iPhone, older (3+ years) | Safari | pending | pending | pending | pending | pending |
| iPad | Safari | pending | pending | pending | pending | pending |
| Android, mid-range (2–3 years old) | Chrome | pending | pending | pending | pending | pending |
| Android, low-end (≤ 3 GB RAM) | Chrome | pending | pending | pending | pending | pending |
| Chromebook (4 GB) | Chrome (ChromeOS) | pending | pending | pending | pending | pending |
| Laptop, integrated GPU | Chrome | pending | n/a | pending | pending | pending |
| Laptop, integrated GPU | Firefox | pending | n/a | pending | pending | pending |
| Mac | Safari | pending | n/a (trackpad) | pending | pending | pending |
| Desktop, discrete GPU, high-DPI | Chrome | pending | n/a | pending | pending | pending |

Pass criteria are in the script (fps ≥ 50 world/district on high-end, ≥ 30 on low-end phones; hall ≥ 30 fps at 1k+ racks; scene recovers after context loss; text readable; audio unlocks on first tap and mute works).

### #160 Accessibility

- **Selection list** (`src/hud/selection/`): a toggle button "Selection list" (shortcut `L`) opens a focusable listbox of whatever the current scene lets you pick: regions (world), datacenters + "Build a datacenter here" (district), every rack slot row-major (hall).
  Arrow keys / Home / End / PageUp / PageDown move a cursor (shown in 3D as hover), Enter or Space selects through the same `routePick` the pointer uses (so placement opens the rack picker, a rack opens the inspector, a region/DC navigates), Escape backs out one level.
  An `aria-live` region announces what happened; selection made with the pointer is reflected in the list.
- **Keyboard-only build loop** is tested twice: jsdom (`SelectionList.test.tsx`) and headless Chromium (`e2e/a11y/keyboard.spec.ts`: start screen → regions → build lot → build DC → hall → place racks → inspect → contracts → accept).
- **`prefers-reduced-motion`** (`engine/motionPrefs.ts`): camera moves snap (no easing), scene transitions become a 160 ms fade with no dolly, the cosmetic clock freezes (LED blink, traffic, workers, steam), new racks appear without the drop-in, tilt-shift is off and the sun stays put (look epic), CSS animations/transitions collapse. Unit-tested in each module.
- Needs real-device verification: screen readers (VoiceOver, TalkBack) with the selection list.
- **Double-click / double-tap a region (world):** opens `#/region/<id>` like the panel's "Enter" button; Enter in the Selection list already opened it, so keyboard and double-click agree. See `packages/web-3d/AGENTS.md` (input section). Needs real-device verification: double-tap feel on a phone (300 ms window, 24 px slop).

### #161 Deploy at `/3d/` on the same origin

- Production URL space: 2D at `https://dctycoon.arnav.tech/`, 3D at `/3d/` (same GitHub Pages site, so one `localStorage`). Vite `base` for web-3d is `/3d/` for `build` and `preview`, `/` for dev (`WEB3D_BASE` overrides). 3D routing is hash-based, so no SPA fallback is needed.
- `scripts/assemble-pages.sh` (used by `deploy-web.yml` and the PR `test` job): builds game-logic, web, web-3d, copies `web-3d/dist` → `web/dist/3d`, runs `check-pages-layout.mjs` (static server, no rewrites: both index pages, every referenced asset, css `url()` fonts, `world.glb`, KTX2 transcoder js+wasm under `/3d/assets`, same API origin in both bundles, link targets).
- GitHub Pages cannot set headers: every JS/CSS/font/image filename is content-hashed; `index.html` is the only unhashed entry and Pages serves it with a short cache.
- **Same API.** Both builds resolve the API base URL through the same module (`packages/web/src/online/config.ts`: `VITE_API_BASE_URL`, else dev localhost, else the `BACKEND_API_URL` constant) and the deploy builds both with the same environment, so both talk to server-go. The check script asserts both bundles embed the same API origin.
- **Same identity and saves.** The 3D app uses `useAppSession` and the persistence modules from `@datacenter-tycoon/web`, so the keys are identical (`datacenter-tycoon:save-v1:<gameId>`, `datacenter-tycoon:save-index`, `datacenter-tycoon:player-identity-v1`, `datacenter-tycoon:tutorial-v1`; verified-run state is stored inside the save). 3D-only prefs use `dctycoon.web3d.*`. `src/session/saveCompat.test.tsx` covers 2D → 3D and 3D → 2D, and guards the e2e seeding helper against drift.
- **CORS:** no change. The browser `Origin` is the scheme + host only (`https://dctycoon.arnav.tech`), identical for `/` and `/3d/`, so the existing server-go `CORS_ALLOWED_ORIGINS` entry already covers it. (Local dev still needs `http://localhost:5174` in the list.)
- Links: "Play in 3D" on the 2D start screen (`StartScreen` takes an optional `alternateClient` prop; the 3D app passes "2D version" to the same component) and "Switch to 2D" at the top of the 3D display settings plus an always-visible "2D" chip by the gear (QA pass); the 2D TopBar has a small "3D" link (`TopBar` `alternateClient`). `platform/clientLinks.ts` resolves them from `BASE_URL` (dev servers link to each other).
- `.railway/railway.ts` has no 3D service (it was retired in `388d132`), so nothing to remove.
- Known quirk (not changed here): in `useHashPanels` (`hud/hudPanels.ts`) jumping from a freshly loaded `#/world` straight to `#/dc/<id>` is reverted to `#/world`; navigating world → district → hall works. Specs go through the district.

### #162 Docs

`packages/web-3d/AGENTS.md` (architecture, scenes, asset pipeline and licences, perf budgets, accessibility, tests, how to add a procedural prop), `packages/web-3d/README.md`, root `README.md` and `AGENTS.md`, `packages/web/AGENTS.md` (exports note).

## Open items needing real devices

- #87 phone fps (mid-range Android + iPhone) — **needs real-device verification**.
- #159 real-device matrix — **needs real-device verification** (table in Phase 10, script in `packages/web-3d/e2e/README.md`).
- #160 screen readers (VoiceOver / TalkBack) with the selection list — **needs real-device verification**.
- #90 iOS context-loss recovery, #93 touch gesture feel (twist threshold ~50°), #96 transition smoothness on phones — **need real-device verification**.

## Spike results (#87)

Scene: `<Canvas frameloop="demand">`, 600×600 ground + grid, near-isometric perspective camera (FOV 30°, pitch 45°, yaw 45°),
5,000 placeholder boxes in ONE `InstancedMesh` (1 draw call for boxes, 3 for the scene), shared `TopBar` overlaid with
`pointer-events: none` container / `auto` panel, started through the shared start screen (`useAppSession`).

| Metric | Result |
|---|---|
| Lazy 3D chunk (`SceneCanvas-*.js`: three + R3F + drei `PerformanceMonitor`) | **936.75 kB raw / 251.80 kB gzip** (Vite 6 production build, 2026-12-20) |
| Initial chunk (`index-*.js`: React 19 + shared web UI + start screen) | 343.19 kB raw / 107.18 kB gzip (+ 37.53 kB CSS / 7.40 kB gzip, banner jpgs 318 kB + 140 kB) |
| drei cost in the lazy chunk | ~1.4 kB (tree-shaken); three + R3F dominate |
| Headless Chrome smoke test (dev and preview builds) | canvas has a WebGL context, HUD present, `elementFromPoint` hits `CANVAS` on the scene and the TopBar on the HUD, game date advances |
| Software GL (SwiftShader, no GPU) with `?bench=1` | ~17 fps — a CPU rasteriser, **not** a performance indicator |
| Fps, empty scene, mid-range Android (target 60) | **needs real-device verification** |
| Fps, 5k instanced boxes, mid-range Android (target ≥ 50) | **needs real-device verification** |
| Fps, empty scene / 5k boxes, iPhone (Safari) | **needs real-device verification** |

Notes: R3F 9.8.2 logs a `THREE.Clock` deprecation warning (internal to R3F, harmless). Dev port is 5174. The lazy chunk is well
above the initial 2D budget, which is why 3D is a separate workspace (ADR) and why #157 will budget it separately.

## References

- [AGENTS.md](../../AGENTS.md), [packages/web/AGENTS.md](../../packages/web/AGENTS.md), [packages/web-3d/AGENTS.md](../../packages/web-3d/AGENTS.md)
- [053 — Isometric 3D Web Client](./053-isometric-3d-web-client.md) (Canvas 2D attempt, removed in `7cbb026`)
- [054 — Unified 2D & 3D Web Frontend](./054-unified-2d-3d-web-frontend.md) (merge into `packages/web`, removed in `7cbb026`)
- GitHub epic [#79](https://github.com/championswimmer/datacenter-tycoon/issues/79)
- Cover art: `assets/images/game-banner-001.jpg`

## Changelog

- 2026-12-20 — created; Phase 1 (foundations) implemented on `feat/web-3d`.
- 2026-12-20 — Phase 2 (rendering core, #89–#96) implemented on `feat/web-3d-render-core`.
- 2026-12-20 — Phase 4 (procedural geometry and asset pipeline, #104–#122) implemented on `feat/web-3d-geometry`.
- 2026-12-20 — Phase 8 (interaction and HUD, #141–#147) implemented on `feat/web-3d-interaction`.
- 2026-12-20 — World map camera is north-up (per-scene `baseYawDeg` + `yawLocked`, viewport-aware `framing`, prefs data v2), world label collision avoidance, and the HUD left column (scene nav + management menu) in one flow container (#123). Needs real-device verification: the phone framing and pinch/pan feel on the north-up map.
- 2026-12-20 — Final QA + polish pass (`fix/web-3d-qa-polish`): hash deep links from `#/world` to `#/dc/<id>` kept; display names in the scene nav; district camera opens on the datacenters / free lot (`SceneModule.focus`); sunny start screen and tokenised dark surfaces; in-flow alert strip; Switch-to-2D + Credits reachable; phone fixes (whole hall reachable via `SceneBounds.portraitFit`, drawers below the bar, nav no longer under the overlay switcher, hall roof fade follows the resolved zoom limit); tutorial card below the bar. Not fixed: see the QA report (night racks are dark silhouettes; start-screen card covers the cover-art logo on 800 px-tall screens; `THREE.Clock` warning is R3F-internal).
- 2026-12-20 — Second QA pass (`fix/web-3d-polish-2`): night is a readable blue hour (district only since #176); money prints `-$9,888.79` everywhere (shared `formatMoney`); the sim pauses behind the tutorial (2D and 3D); one scroll area per dialog (`--embed-*`) and a padded RegionPanel; compact phone top bar (≈ 100 px); forgiving region taps (28 px pin radius; labels via `pickRegionLabel`); the start screen scrolls on phones (it was clipped: `overflow: hidden` page) and fits 1280×800 with logo and 2D link; automated phone touch audit (`e2e/touch`, 390×844 + 360×640, 3D + 2D start screen/tutorial) in the `web3d-visual` CI job. Needs real-device verification: swipe feel and the compact top bar on iOS Safari / Android Chrome.
