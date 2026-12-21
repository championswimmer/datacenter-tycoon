---
name: Region Lot Grid
description: Region layout becomes game logic — every region gets a seeded grid of lots, infrastructure lots, implicit roads, and each datacenter occupies one lot (plus 2D, 3D and CLI clients on top).
status: started
created: 2026-12-21
updated: 2026-12-21
owner: game-logic
---

## Progress

- [x] **Phase 1 — game-logic core, server parity, docs** (this phase)
  - [x] 1.1 Types: `RegionLotKind`, `InfrastructureKind`, `RegionLot`, `RegionGrid`, `Region.grid`, `Datacenter.lotId`, `RegionBlueprint`
  - [x] 1.2 Tunables in `balance/region-grid.ts`; pure generator `generateRegionGrid(seed, regionId)` (independent hash, not `rngState`, not the `generateMap` stream)
  - [x] 1.3 `generateMap` attaches grids; `newGame` regions all carry one; power/wage stream proven byte-identical
  - [x] 1.4 Pure grid helpers: `regionGridRoads`, `regionLotAutoPickOrder`, `pickDefaultRegionLot`, `regionGridLotAt`, `extendRegionGridWithBuildableRows`
  - [x] 1.5 `BuildDatacenter` optional `lotId`, auto-pick, error codes `lot_not_found | lot_not_buildable | lot_occupied | region_full`
  - [x] 1.6 Queries: `regionLotViews`, `availableRegionLots`, `regionLotCounts`, `datacenterLot`, `defaultLotForNewDatacenter`; `canBuildInRegion` + `regionBuildBlockReason` know about lots
  - [x] 1.7 Save v15 + migration (`attachRegionLots`), lazy `ensureRegionLots` for stored pre-v15 states
  - [x] 1.8 Leaderboard validation: optional `lotId` (server-go + deprecated TS server), ruleset decision, golden fixtures, bundle regenerated
  - [x] 1.9 Fixtures/type fixes outside game-logic; docs (README, ARCHITECTURE, AGENTS)
- [x] **Phase 2 — 2D web UI**
  - [x] 2.1 Region lot map (grid, roads, infrastructure icons, occupied/free lots) in the region panel
  - [x] 2.2 Lot picker in `NewDatacenterModal` (preselect `defaultLotForNewDatacenter`, send `lotId`)
  - [x] 2.3 Show "no free lots" via `regionBuildBlockReason`; show the lot of each datacenter
- [x] **Phase 3 — web-3d district from the game-logic grid**
  - [x] 3.1 Replace the cosmetic lattice with `Region.grid` + `regionGridRoads` (roads on grid lines); keep trees/water/houses as client dressing (`districtGenerator.ts`: uniform 16×10-tile lots, one road tile between them, 9-tile town margin)
  - [x] 3.2 Procedural 3D assets for `power_station`, `network_switch`, `substation`, `cooling_plant` (`render/infrastructureLots.ts`; placed by `scenes/district/infraProps.ts`, merged into one mesh)
  - [x] 3.3 Place datacenters by `Datacenter.lotId`; lot picking → `BuildDatacenter { lotId }` (`pickDistrict` → `ScenePick.buildLot{lotId}` → `requestBuildDatacenter(regionId, lotId)` → `NewDatacenterModal lotId`; infrastructure lots show a hover/tap label)
  - [x] 3.4 Rewire infrastructure links: power station → substation trunks, substation → datacenter feeds, fibre to the nearest network switch (all at `anchors.feed`, routed on the grid roads)
- [ ] **Phase 4 — CLI**
  - [x] 4.1 `dc build --lot <lotId|col,row>` (friendly error mapping; result reports the landed lot; `lotId` omitted without `--lot`)
  - [x] 4.2 `region lots [regionId] [--ascii|--json]` (site plan + counts), lot in `ls datacenters`, TUI datacenters tab and catalog tab (`lots free x/y`)

## Overview

Until now a datacenter had no location inside its region: the 3D client invented a district layout from `hash(seed, regionId)`
and assigned datacenters to cosmetic lots by build order. This plan makes the layout part of game logic so every client
(2D, 3D, CLI, server replay) agrees on where things are: each region gets a deterministic grid of lots, some lots hold
regional infrastructure (power station, network switch, substation, cooling plant), roads run along the grid lines, and each
datacenter occupies one buildable lot, chosen by the player or auto-picked. Phase 1 (this document's implemented part) is the
game-logic core, the save/server parity and the public API; phases 2–4 are the client work built on it.

## Architecture

```mermaid
flowchart LR
    Seed[game seed] --> Hash[regionGridSeed = hash seed, regionId]
    Hash --> Gen[generateRegionGrid]
    Gen --> Grid[Region.grid: RegionGrid]
    Grid --> Roads[regionGridRoads]
    Grid --> Order[regionLotAutoPickOrder]
    Build[BuildDatacenter lotId?] --> Reduce[reduce]
    Order --> Reduce
    Reduce --> DC[Datacenter.lotId]
    DC --> Views[regionLotViews / regionLotCounts / availableRegionLots]
    Grid --> Views
    Views --> Web2D[2D lot map + picker]
    Views --> Web3D[3D district]
    Views --> CLI[CLI region lots]
```

```mermaid
sequenceDiagram
    participant UI
    participant Q as query/region-lots
    participant R as reduce
    UI->>Q: defaultLotForNewDatacenter(state, regionId)
    Q-->>UI: lot (preselect) or undefined (region full)
    UI->>R: BuildDatacenter {specId, dcId, regionId, lotId?}
    R->>R: ensureRegionLots (legacy states) → power/staff check → resolve lot
    R-->>UI: state with Datacenter.lotId (or Error with data.code)
```

### Key decisions

- **Single source of truth**: occupancy is derived from `Datacenter.lotId`; `Region.grid` never stores occupants.
- **Persisted grid**: `Region.grid` lives in `GameState` (≈ 20 KB of JSON across 8 regions; a fresh state grows from ≈ 8.7 KB to ≈ 28 KB canonical) so state is self-describing for save/load, network sync and the
  goja replay; it is generated at `newGame` and never regenerated for an existing state.
- **Independent hash**: `regionGridSeed(seed, regionId) = mix(seed >>> 0, fnv1a(regionId), 0x10751d)` feeds a private mulberry32 stream. It never
  touches `rngState` or the two-draws-per-region `generateMap` stream, so existing seeds keep identical power cost and wage (asserted in
  `sim/region-grid.test.ts` against values captured before the change).
- **Roads are implicit**: every grid line (perimeter included) is a road; `regionGridRoads` is the one place that turns that into segments.
- **Naming**: "lot" everywhere, to avoid the rack-floor `GridPosition` / `DatacenterGrid` vocabulary and the banned audit identifiers `findFirstAvailableSlot` / `countAvailableSlots`.

### Final API (game-logic, all exported from `src/index.ts`)

```ts
// types.ts
type InfrastructureKind = "power_station" | "network_switch" | "substation" | "cooling_plant";
type RegionLotKind = "buildable" | InfrastructureKind;
interface RegionLot { id: string; col: number; row: number; kind: RegionLotKind }       // id = `${regionId}:${col}:${row}`
interface RegionGrid { cols: number; rows: number; lots: RegionLot[] }                  // row-major
interface Region { /* … */ grid: RegionGrid }
type RegionBlueprint = Omit<Region, "grid">                                            // REGION_CATALOG entries
interface Datacenter { /* … */ lotId: string }

// sim/region-grid.ts
function generateRegionGrid(gameSeed: number, regionId: string): RegionGrid
function regionGridSeed(gameSeed: number, regionId: string): number

// entities/region-grid.ts
function regionLotId(regionId: string, col: number, row: number): string
function regionGridLotAt(grid: RegionGrid, col: number, row: number): RegionLot | undefined
function isInfrastructureLotKind(kind: RegionLotKind): kind is InfrastructureKind
const INFRASTRUCTURE_LOT_KINDS: readonly InfrastructureKind[]
interface RegionRoadSegment { orientation: "horizontal" | "vertical"; position: number; from: number; to: number; perimeter: boolean }
function regionGridRoads(grid: Pick<RegionGrid, "cols" | "rows">): RegionRoadSegment[]
function regionLotAutoPickOrder(grid: RegionGrid): RegionLot[]
function pickDefaultRegionLot(grid: RegionGrid, occupiedLotIds: ReadonlySet<string>): RegionLot | undefined
function extendRegionGridWithBuildableRows(regionId: string, grid: RegionGrid, extraRows: number): RegionGrid

// entities/region.ts
function regionOccupiedLotIds(regionId: string, datacenters: readonly Datacenter[]): Set<string>
function regionDefaultLot(region: Region, datacenters: readonly Datacenter[]): RegionLot | undefined
function regionHasPowerAndStaffFor(region: Region, spec: DatacenterSpec, datacenters: readonly Datacenter[]): boolean
type RegionBuildBlockReason = "no_free_lots" | "power" | "staff"
function regionBuildBlockReason(region, spec, datacenters): RegionBuildBlockReason | null
function canBuildInRegion(region, spec, datacenters): boolean                           // now also needs a free lot

// query/region-lots.ts   (state: Pick<GameState, "map" | "datacenters">)
interface RegionLotView extends RegionLot { occupantDatacenterId?: DatacenterId; available: boolean }
interface RegionLotCounts { total: number; buildable: number; occupied: number; free: number }
function regionLotViews(state, regionId): RegionLotView[]
function availableRegionLots(state, regionId): RegionLot[]          // auto-pick order; [0] === default lot
function regionLotCounts(state, regionId): RegionLotCounts
function datacenterLot(state, dcId): RegionLot | undefined
function defaultLotForNewDatacenter(state, regionId): RegionLot | undefined

// state/region-lots.ts
function attachRegionLots(state): state with grids + lotIds                // migration, idempotent
function ensureRegionLots(state: GameState): GameState                      // identity when complete; used by BuildDatacenter

// state/reduce.ts
{ type: "BuildDatacenter"; specId; dcId; regionId; lotId?: string }
type BuildDatacenterLotErrorCode = "lot_not_found" | "lot_not_buildable" | "lot_occupied" | "region_full"
```

### Rules

- **Auto-pick order** (`regionLotAutoPickOrder`): buildable lots sorted by Manhattan distance to the nearest `power_station`, then `row`, then `col`
  (no power station → plain row-major). `BuildDatacenter` without `lotId` takes the first free one; none → `region_full`.
- **Errors** carry `error.data = { code, regionId, lotId? }`: `lot_not_found` (lot not in *that region's* grid), `lot_not_buildable` (infrastructure lot),
  `lot_occupied`, `region_full`. Existing errors (`Insufficient power or staff in region`, `Datacenter already exists`) are unchanged and are
  checked before the lot.
- **Generation**: 6–9 columns × 5–7 rows; exactly 1 `power_station` (perimeter), 1–2 `network_switch`, 1–2 `substation`, 0–1 `cooling_plant`, each placed on
  the free cell farthest (Manhattan + jitter) from infrastructure already placed (never adjacent in practice; tested over 1200 grids). Guaranteed
  ≥ 16 buildable lots (24 with these bounds). Tunables: `balance/region-grid.ts`.
- **Saves**: `SAVE_VERSION = 15`. `migrate` (v7–v11, v13, v14 and current) generates missing grids from `state.seed` and assigns missing `lotId`s in
  `(builtAtTick, id)` order with the auto-pick rule; a region with more datacenters than buildable lots gets extra rows of buildable lots appended.
- **Replay / leaderboard**: `lotId` is optional in the leaderboard action schema (server-go via new `optional` schema fields, deprecated TS server for parity); an
  omitted `lotId` behaves exactly as before. `ensureRegionLots` makes stored pre-v15 authoritative states replayable (they are plain JSON, not run through `migrate`).
  **No `rulesetId` bump** (`leaderboard-ruleset-v1` stays): old action chains replay unchanged, and a bump would reject every in-flight client run at genesis.
  Genesis/state *hashes* do change (the state shape grew), so `server-go/testdata/*golden.json` were regenerated; only hashes and `canonLen` moved, metrics are identical.
  Known behavioural edge: a (practically unreachable) run that builds more datacenters in one region than it has lots now fails replay with `region_full`.

## Phase 1 — game-logic core, server parity, docs

**Done.** See the checklist; files:

- `packages/game-logic/src/{types.ts, balance/region-grid.ts, sim/region-grid.ts, sim/mapgen.ts, entities/region-grid.ts, entities/region.ts, query/region-lots.ts, state/region-lots.ts, state/reduce.ts, save/serialize.ts, catalog/regions.ts, perf/fixtures.ts}` and their tests.
- `packages/server-go/internal/leaderboard/validation.go` (+ test), `packages/server-go/jsbridge/bundle.js`, `packages/server-go/testdata/*golden.json`, `packages/server/src/leaderboard/validation.ts` (+ test).
- Fixture type fixes: `packages/web/src/store/query-boundary.test.ts`, `ui/map/RegionTable.test.tsx`, `ui/contracts/CompletedList.test.tsx`.

## Phase 2 — 2D web UI

**Goal**: show where datacenters sit and let the player choose the lot.

### Step 2.1 — Region lot map

- File: `packages/web/src/ui/map/` (new component in the region panel)
- Render `regionLotViews(state, regionId)` as an SVG/CSS grid; draw `regionGridRoads` as gutters; icons per `RegionLotKind`; occupied lots show the datacenter name.
- Acceptance: no gameplay logic in web (use the queries); `npm run audit:query-boundary` passes.

### Step 2.2 — Lot picker in `NewDatacenterModal`

- File: `packages/web/src/ui/onboarding/NewDatacenterModal.tsx`
- Preselect `defaultLotForNewDatacenter`; click a free lot to override; dispatch `BuildDatacenter` with `lotId` only when the player picked a non-default lot (or always — both are valid).
- Acceptance: touch-audit on phones (tap + swipe-scroll) still passes; disabled reason from `regionBuildBlockReason`.

## Phase 3 — web-3d district

**Goal**: the district is drawn from `Region.grid`, not invented client-side.

- Replace `districtGenerator.ts` road lattice/lots with the game-logic grid; keep cosmetic dressing (trees, parks, houses, water, traffic) client-side and seeded.
- New procedural assets for the four infrastructure kinds; roads on `regionGridRoads`; place campuses by `Datacenter.lotId` (replaces `layoutDistrict`'s build-order assignment); lot picking dispatches `BuildDatacenter { lotId }`.
- Update `packages/web-3d/AGENTS.md` (district section) when done; the "never in `GameState`" wording already says lot grid/roads/infrastructure come from game-logic.

## Phase 4 — CLI

- `dc build --lot <lotId>`; `region lots <regionId>` printing the grid (`regionLotViews`) with kinds, occupants and counts; lot column in datacenter lists. Use only the exported queries.

## References

- [055 — 3D Isometric Client](./055-3d-isometric-client.md) (Phase 6 district: cosmetic layout this plan supersedes)
- `packages/game-logic/docs/ARCHITECTURE.md`, `packages/game-logic/README.md` ("Region lots")
- [050 — Verified Leaderboard Replay Chain](./050-verified-leaderboard-replay-chain.md), [053 — server-go migration](./053-server-go-migration.md)

## Changelog

- 2026-12-21 — created; phase 1 implemented (game-logic core, save v15, leaderboard schema parity, goldens + bundle regenerated).
- 2026-12-21 — phase 2 implemented (2D): `ui/map/RegionLotMap.tsx` site plan in `RegionPanel` (tap a free lot → `onBuild(lotId)` → `NewDatacenterModal lotId`), lot `<select>` + "Region full — no free lots" in the modal, "Lots free" column in `RegionTable`, lot label per datacenter in the panel list.
- 2026-12-21 — phase 4 (CLI) implemented: `packages/cli` `dc build --lot`, `region lots`, lot display in `ls datacenters` and the TUI.
- 2026-12-21 — phase 3 implemented (web-3d district rendered from `Region.grid`; `RenderRegion.grid` / `RenderDatacenter.lotId`; lot picking threads `lotId`; low tier thins town trees/buildings via `userData.thin`).
