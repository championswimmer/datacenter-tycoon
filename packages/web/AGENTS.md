# AGENTS.md — `@datacenter-tycoon/web`

## Framework Decision (ADR)

**Stack**: React 19 + Vite + TypeScript + Vanilla CSS + CSS Modules.

| Concern | Choice | Rationale |
|---|---|---|
| Framework | **React 19 + TypeScript** | `useSyncExternalStore` is a perfect fit for the game store pattern; largest ecosystem; no engine baggage. |
| Bundler / dev | **Vite** | Fast HMR, native ESM, minimal config, matches repo's ESM-first stance. |
| Styling | **Vanilla CSS + CSS variables + CSS Modules** | Zero runtime, intentional neon design, no Tailwind. |
| State | **Custom store** over `reduce()` from `game-logic` + `useSyncExternalStore` | Game state is already a pure reducer; no Redux/Zustand needed. |
| Routing | **Hash-based mini-router** | `#/...` routes views inside `Shell` with no `react-router` dependency. |
| Tests | **Vitest** (components) + `node --test` for pure modules | De-facto Vite pairing. |

## Rules

- **No game rules here.** All simulation logic lives in `@datacenter-tycoon/game-logic`. This package is a view + input layer.
- Shared gameplay queries (contract buckets, contract fit, datacenter available capacity, maintenance staffing affordances, move-target discovery, effective datacenter infrastructure, upgrade affordances) must come from exported `@datacenter-tycoon/game-logic` helpers or thin web selectors over those helpers — never from UI-local reducers or helper files.
- Contract-market and assignment UI must keep region-affinity badges, allowed-region copy, and eligible-datacenter filtering sourced from canonical selectors / game-logic summaries. Do not rebuild whitelist logic locally or re-enable blocked wrong-region datacenters in component code.
- Treat `datacenter.spec.powerCapacityKw`, `coolingCapacityBtuPerHr`, `bandwidthGbps`, `networkType`, and `coolingType` as blueprint-display fields only. Upgrade-aware UI must render canonical infrastructure/upgrade selectors instead of raw spec capacities.
- Import game logic via the package name (`@datacenter-tycoon/game-logic`), never via relative paths across packages.
- Keep UI state separate from game state. Game state comes from `game-logic`; UI state (selected tab, modals open, etc.) lives in the frontend only.
- Online leaderboard identity is browser-local: when no stored identity exists, the start flow may register the chosen unique username with the backend, persist the returned `playerId`, and reuse that same identity for future submissions. Do not force re-registration for every run.
- Prefer presentational components that take game state as props.
- All CSS goes through CSS Modules (`.module.css`) or the global theme files in `src/theme/`. No inline styles except dynamic values.
- The theme playground route `#/__theme` is dev-only — gate it with `import.meta.env.DEV`.
- Mobile-first responsive rules live in `src/theme/tokens.css`, `src/theme/global.css`, and `src/ui/responsive.ts`. Keep phone layout changes at `max-width: 767px`, tablet adjustments at `max-width: 1023px`, and preserve desktop behavior above those breakpoints unless a bug is being fixed.
- Use a minimum 44px touch target for interactive controls on phone/coarse-pointer layouts, with 48px preferred for floating edge tabs, icon-only buttons, and dismiss controls.
- Phone navigation panels should become overlay drawers or bottom sheets that use `var(--safe-area-*)` padding and `var(--mobile-bottom-sheet-max-height)` / `var(--mobile-drawer-max-width)` instead of fixed desktop widths.
- Scroll-heavy drawers and modal bodies should own their own scrolling and include visible affordances such as inset shadows or grab handles so phone users can tell when content continues offscreen.

- **Money text goes through `src/store/formatMoney.ts`** (`formatMoney` abbreviated, `formatMoneyExact` full): the sign comes before the currency symbol (`-$9,888.79`, never `$-9,888.79`). Do not hand-roll `` `$${n.toLocaleString()}` `` in a component; `Intl.NumberFormat` currency formatters are fine.
- **Embedded pages:** page-level scroll containers read `--embed-height` / `--embed-overflow` / `--embed-flex` (unset in 2D) so a host that owns the scroll area (the 3D dialog body) can make them flow at natural height. Horizontal-only scrollers set `overflow-y: hidden`.
- **Large floors are windowed** (`ui/floor/Grid.tsx`, `virtualization.ts`): only grids above 120 slots (hyperscale) mount just the slots near the viewport. Anything that adds per-slot DOM or looks slots up by DOM order must work with unmounted slots; use `data-slot-row` / `data-slot-position`, and read state, not the DOM, for "all slots". See `docs/performance.md`.
- **Rack building** is "arm a type, then click slots" (the build bar, `ui/floor/RackPalette.tsx`, plan 058; there is no rack modal). Rules:
  - Place racks only through `ui/floor/placeRack.ts` (`placeRack` / `usePlaceRack`): it validates against the store's latest state, dispatches `PlaceRack` and plays the click. `FAILURE_MESSAGES`, `checkRackPlacement` and `rackBuildBlocks` there are the only copy of the reasons; legality itself comes from game-logic (`canPlaceRack`, `rackPlacementBlocker`).
  - The armed spec id is host UI state (2D: `FloorView`; 3D: `interactionStore.build`). The palette owns the tooltip, keyboard (roving toolbar, `B`, `Esc`, both ignored behind an `aria-modal` dialog), blocked icons, auto-stop and the status line; a reason it showed disappears once that type can be built again. Hosts are keyed by datacenter so nothing said or armed carries over.
  - One press places one rack: slot buttons cancel the key repeats of Enter / Space (focus moves on to the next free slot, so a held key would otherwise keep buying).
  - Per-kind colours are the `--rack-compute|memory|storage|gpu` tokens (`theme/tokens.css`, re-tuned by the 3D sunny theme). Never pick a neon colour per kind by hand.
  - `ui/floor/buildDock.ts` (`BuildDockContext`): `DatacenterView` gives the floor a slot that is a direct child of its scroller, so the bar spans the view and can stick to the bottom of the screen. The palette root is a size container: give it a definite width.
  - Floor layout by window height (`DatacenterView.module.css`, `FloorView.module.css`): above 520 px (and ≥ 768 px wide) the floor keeps its own scroll box, with a capped header up to 820 px, so a wide hall's horizontal scrollbar stays above the bar; on phones and at ≤ 520 px the whole view scrolls and the bar is sticky.
  - Phone icons turn off `-webkit-tap-highlight-color` (the default flash is a square behind the rounded icon).
- **`TopBar compact`** is the 3D client's phone layout (two short rows, secondary stats behind a toggle); the default layout is unchanged.
- **`usePauseWhileOpen(open)`** (`store/pauseWhileOpen.ts`) pauses the sim while a blocking first-run modal (the tutorial) is open and restores the previous speed after.
- **New games start paused.** `createFreshSession` (`store/persist.ts`) reduces `SetSpeed 0` onto the fresh state (not in `game-logic`'s `newGame()`: the CLI and Go server keep their defaults); loaded saves keep their saved speed. `useFirstRackNudge()` (`store/useFirstRackNudge.ts`) fires on the 0 → ≥1 total-rack transition while mounted and paused (never on mount, once per session; cleared by speed > 0 or `dismiss()`); `Shell` and the 3D `Hud` pass it to `TopBar` (`highlightPlay` pulses ▶, `underBar` slot) and render `ui/onboarding/StartTimelineNudge` (`role="status"`, Start ▶ = `SetSpeed 1`, ✕). Placement tokens `--nudge-*` (2D floats under the bar; 3D `sunny.css` makes it in flow like `--alert-*`).

## Save storage (#50)

Game saves live in **IndexedDB** (`store/saveBackend.ts`: db `datacenter-tycoon`, store `kv`, string keys → the same JSON strings the old `localStorage` held), not `localStorage`. Everything else small (player identity, tutorial-seen, 3D look/camera prefs) stays in `localStorage`.

- **Async API.** Call/await `initPersistence()` before reading (`useAppSession` does; `isPersistenceReady()` says if it already resolved). `loadSaveData` / `loadSave` / `createLoadedSession` / `bootstrapStore` / `clearSave` / `clearAllSaves` are async. `getSaveIndex` / `getLatestSaveInfo` / `hasAnySaves` stay synchronous, served from an in-memory mirror of the index (empty until init resolves; `subscribeSaveIndex` notifies on change). `useAppSession` exposes `isLoadingSaves`; `StartScreen` shows a quiet placeholder (invisible for the first 250 ms, so a fast open never flashes "Play" before "Load Game").
- **Writes.** `writeSaveData` stays synchronous to callers: it serializes now (a snapshot of that moment) and queues the payload. The queue writes one transaction at a time and keeps only the newest pending snapshot per game, so autosaves cannot interleave or pile up. Save + index go in one IndexedDB transaction. `attachAutosave` flushes its debounced tick save on `pagehide` and when the page becomes hidden; `flushSaves()` awaits the queue. Never `await` before enqueueing in an unload path.
- **Fallback.** IndexedDB missing, throwing on open, or failing a probe read → `localStorage` (same keys as before #50), detected once in `initPersistence`; an IndexedDB failure mid-session degrades to it too. If neither persists the backend is in-memory and `storageStatus` raises the `unavailable` notice ("progress will be lost when you close or reload"). `QuotaExceededError` raises `quota` (cleared by the next good write). Notices surface through `useAppSession().statusMessage` (it outranks the leaderboard notices: it is about losing progress), so both clients show them in their existing status banner.
- **Migration.** On first load with IndexedDB, `store/saveMigration.ts` moves `datacenter-tycoon:save-v1*` and `datacenter-tycoon:save-index` out of `localStorage`: copy → read back and compare → merge the index inside the write transaction → only then delete the `localStorage` copies. Idempotent, safe to interrupt (copies survive until verified), and when both stores hold a game the one with the later `updatedAt` wins. Unreadable saves are left alone. `clearAllSaves` also removes any leftovers so a reset cannot resurrect them.
- **Multi-tab.** Each index entry carries `rev` and `writer` (additive fields; the envelope and `APP_SAVE_VERSION` did not change). A tab writing a game whose stored `rev` moved since it last read/wrote it (by another tab) is a conflict: **last writer wins** and the `conflict` notice shows (20 s). A `BroadcastChannel` also tells a tab running game X the moment another tab saves X, and refreshes other tabs' start-screen "latest save".
- Do not add `navigator.storage.persist()` calls without a design note: Firefox shows a permission prompt for it. `estimateStorage()` (`navigator.storage.estimate()`) is available for diagnostics. The 128 KB payload warning (`SAVE_PAYLOAD_WARN_BYTES`) is kept as a console diagnostic.
- Tests use `fake-indexeddb` (dev dependency; `src/test-setup.ts` installs the globals). Give each test a fresh `new IDBFactory()` and call `resetPersistenceForTests()`; `saveStorage.test.ts` is the reference for migration / fallback / queue / multi-tab.

## Code splitting (#48)

- Pages and dialogs that are not on the first-paint path (start screen → shell → DC floor) are lazy chunks: define them with `lazyWithPreload` from `src/ui/lazy.tsx` (`React.lazy` plus `.preload()`), wrap them in `<Suspense>` (`PanelFallback` for pages, `null` for click-opened dialogs) and register `.preload` with `useIdlePrefetch` so they are fetched while idle. Route pages and the tutorial live in `ui/shell/lazyViews.ts`.
- Never import a lazy component statically anywhere else (that folds it back into the entry chunk). Keep the first-paint path eager.
- `npm run perf:budgets -w @datacenter-tycoon/web` checks the largest asset *and* the initial-load JS/CSS; see `docs/performance.md`.
- Tests that open a lazy view must `await findBy…` (or `waitFor`) instead of `getBy…`.

## Shared exports (consumed by `@datacenter-tycoon/web-3d`)

`package.json#exports` exposes **source** subpaths so the 3D client (`packages/web-3d`) reuses the store, selectors, persistence, online sync, audio, router, session hook and dialogs instead of duplicating them:

- `store/*` (`gameStore`, `selectors`, `persist`, `playerIdentity`, `tickFractionStore`, `gameTime`, `tickDriver`, `ids`, `audioEvents`, `tutorialPersist`, `storeContext`, …), `online/*`, `audio/*`, `router/*`, `platform/*`, `session/useAppSession`
- `ui/<dir>/<Component>` for every component (e.g. `ui/topbar/TopBar`, `ui/floor/RackPalette`, `ui/contracts/ContractsPage`), plus `ui/responsive`, `ui/dialogFocus`, `ui/help/tutorialContent`, `ui/floor/placeRack`
- `theme/primitives`, `theme/tokens.css`, `theme/global.css`, `desktop-types` (ambient `Window.desktop` typing)

- `platform/clientLinks` (`playIn3dUrl`, `view2dUrl`): 3D is the production default at `/`, while 2D is explicit at `/2d/`. Root `npm run dev:web` composes both on the same origin (`5173`), while explicitly named standalone package commands intentionally remain separate. `StartScreen` takes an optional `alternateClient` link; the 2D `App` passes "Play in 3D", the 3D app passes "2D version". Both clients use the same `persist` / `playerIdentity` / `useAppSession` modules on one origin, so **changing a storage key, the save envelope or where saves live changes both clients** (`packages/web-3d/src/session/saveCompat.test.tsx` guards it). Normal in-game links call `switchClient`, which pauses the sim, proves the exact durable save, and navigates with an explicit resume game id; ordinary home links never auto-resume.

Rules: dialogs/pages must depend only on `StoreProvider` (no `Shell` context) so they render over a 3D canvas; do not add dependencies from `packages/web` to `packages/web-3d`. `packages/web-3d/src/shared-web-exports.test.tsx` guards this.

## Time and the tick→calendar mapping

- Internally, `state.tick` is the **number of elapsed months** since January 2025 (`EPOCH_YEAR`). Convention: **1 tick = 1 month**.
- **Never render `state.tick` directly** in any UI component. Always convert via helpers in `src/store/gameTime.ts`:
  - `tickToGameDate(tick, fraction?)` — integer tick + optional sub-tick fraction → `GameDate { year, month, day }`
  - `formatGameDate(d)` — `"15 Mar 2025"` (full date; use in HUD)
  - `formatGameDateShort(d)` — `"Mar 2025"` (month/year; use in log feed, sparkline)
  - `monthsAndDaysBetween(...)` / `formatRemaining(months, days)` — for contract expiry labels
- For **day-level precision** (advancing day display within a month), use `useTickFraction()` from `src/store/tickFractionStore.ts`. This hook subscribes to a per-frame external store updated by the tick driver — only components that call it re-render every animation frame.
- Code identifiers (`selectTick`, `expiresAtTick`, `startedAtTick`, `tickOpex`, `useTickDriver`, `setTickFraction`, etc.) intentionally retain the word "tick" — this is fine. Only **user-visible strings** must use calendar language.
