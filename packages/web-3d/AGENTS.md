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
```

The local API server only allows `http://localhost:5173` by default. To use online features from the 3D dev server, run it
with `CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174`.

## Layout

```
packages/web-3d/src/
├── main.tsx, App.tsx      # entry; start screen + session via the shared useAppSession
├── GameScreen.tsx         # lazy canvas + HUD overlay (three.js/R3F live in the lazy SceneCanvas chunk)
├── hud/                   # overlay HUD: pointer-events none container, `auto` panels (shared TopBar, dialogs)
├── scene/                 # R3F <Canvas> mount, camera rig, placeholder scene (imperative three.js lives here)
├── theme/                 # 3D client base styles (sunny theme tokens land in #154)
└── test-setup.ts
```

URL flags on the game screen (for device measurement, #87): `?stats=1` shows an fps/frame-time readout, `?bench=1`
renders every frame while orbiting (worst case, implies `stats`).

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
