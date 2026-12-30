---
name: Seamless 2D/3D Session Switching
description: Make 3D the default web client and preserve the running shared save automatically when switching clients.
status: completed
created: 2026-12-30
updated: 2026-12-30
owner: web
---

## Progress

- [x] **Phase 1 — Persistence and deployment architecture**
  - [x] 1.1 Trace shared persistence, session startup, client links, and the Pages assembly pipeline
  - [x] 1.2 Record the conservative routing and active-session handoff design
- [x] **Phase 2 — Active-session handoff**
  - [x] 2.1 Add a versioned client-handoff URL contract and exact-state snapshot/flush helper
  - [x] 2.2 Auto-resume explicitly handed-off saves in the shared session hook
  - [x] 2.3 Wire in-game switches in both clients and preserve compatible hashes
- [x] **Phase 3 — 3D-default deployment**
  - [x] 3.1 Serve 3D at the site root and the explicit 2D client at `/2d/`
  - [x] 3.2 Add a static compatibility redirect from the former `/3d/` path
  - [x] 3.3 Update links, workflow text, checks, developer docs, and preview defaults
- [x] **Phase 4 — Verification and completion**
  - [x] 4.1 Add focused handoff and default-mode tests
  - [x] 4.2 Run relevant tests, typechecks, and assembled-site verification
  - [x] 4.3 Mark the plan complete and commit the coherent change set

## Overview

The 3D client becomes the primary Datacenter Tycoon web experience, while 2D remains available at an explicit `/2d/` entry point. In-game switches must not return the player to the start screen or load an unrelated latest save: the source client snapshots the current store and verification state, flushes that exact save, navigates with an explicit game id, and the destination auto-resumes that id. The existing save envelope, game save version, IndexedDB/localStorage migration, and save-index behavior remain unchanged.

## Architecture

```mermaid
sequenceDiagram
    participant A as Active client
    participant P as Shared persistence
    participant B as Destination client
    A->>A: Snapshot current GameState + verification
    A->>P: writeSaveData(snapshot), flushSaves()
    A->>B: navigate with ?resume=<gameId> and compatible hash
    B->>P: initPersistence()
    B->>P: createLoadedSession(gameId)
    B->>B: consume resume marker and open exact game
```

```mermaid
flowchart LR
    ROOT["/ (3D default)"] -->|2D version| TWO["/2d/ (explicit 2D)"]
    TWO -->|3D default| ROOT
    LEGACY["/3d/ (legacy)"] -->|static redirect| ROOT
```

Key decisions:

- The handoff marker is a URL parameter, not a save-envelope field and not a permanent active-game preference. Ordinary home-screen loads continue to show the home screen and normal saved-game controls.
- A switch only auto-loads the explicitly named save. Missing or outdated handoff saves produce an error instead of silently creating a game or silently selecting a different save.
- Production clients remain on one origin and continue sharing the existing IndexedDB/localStorage persistence backend. No game rules or gameplay reducers are added to either client.
- Development servers remain independently addressable on ports 5173 and 5174. Production-path and assembled-site behavior is authoritative for the same-origin handoff.
- `/3d/` remains as a no-script-data static redirect for bookmarks and older links; the client itself is built at `/`.

## Phase 1 — Persistence and deployment architecture

**Goal**: Confirm the current state and choose an additive design.

### Step 1.1 — Trace the existing system

- Files: `packages/web/src/store/persist.ts`, `packages/web/src/session/useAppSession.ts`, `packages/web/src/platform/clientLinks.ts`, `packages/web-3d/src/App.tsx`, `scripts/assemble-pages.sh`
- Verify how saves migrate and flush, how clients share `useAppSession`, and how Pages outputs are assembled.
- Acceptance: the design reuses persistence and introduces no save-version migration.

### Step 1.2 — Record the routing and handoff contract

- File: `.agents/plans/062-seamless-2d-3d-session-switching.md`
- Record the exact-save URL handoff and the root/`2d` deployment topology.
- Acceptance: assumptions and failure behavior are explicit.

## Phase 2 — Active-session handoff

**Goal**: Switch an active game without losing its current state or falling through to another save.

### Step 2.1 — Add the handoff contract

- Files: `packages/web/src/session/clientHandoff.ts`, `packages/web/src/session/clientHandoff.test.ts`
- Build destination URLs with an explicit resume game id and compatible hash.
- Snapshot the live store plus verification controller, stop further autosaves, flush, then navigate.
- Acceptance: the test observes the exact snapshot and completed write before navigation.

### Step 2.2 — Auto-resume an explicitly handed-off game

- Files: `packages/web/src/session/useAppSession.ts`, `packages/web/src/App.test.tsx`, `packages/web-3d/src/App.test.tsx`
- After persistence initialization, load only the game id named by the handoff marker.
- Clear consumed markers; show a targeted error for missing/outdated saves and never create a fresh fallback.
- Acceptance: an ordinary home load stays home, while a handoff load opens the named session.

### Step 2.3 — Wire both in-game clients

- Files: `packages/web/src/ui/topbar/TopBar.tsx`, `packages/web/src/ui/shell/Shell.tsx`, `packages/web-3d/src/GameScreen.tsx`, `packages/web-3d/src/hud/Hud.tsx`, `packages/web-3d/src/hud/settings/SettingsMenu.tsx`
- Intercept normal same-window switch clicks with the shared handoff controller while retaining navigable anchors.
- Acceptance: both client controls trigger exact-session handoff; datacenter hashes remain compatible.

## Phase 3 — 3D-default deployment

**Goal**: Publish one primary 3D entry point with 2D as an explicit alternative.

### Step 3.1 — Reverse the production base paths

- Files: `packages/web/vite.config.ts`, `packages/web-3d/vite.config.ts`, `scripts/assemble-pages.sh`
- Build 3D for `/`, build 2D for `/2d/`, and assemble both outputs without colliding asset trees.
- Acceptance: `index.html` is 3D and `2d/index.html` is 2D.

### Step 3.2 — Preserve old links

- Files: `scripts/assemble-pages.sh`, `packages/web-3d/scripts/check-pages-layout.mjs`
- Emit a static `/3d/` redirect to `/` and test that it resolves.
- Acceptance: the layout check verifies `/`, `/2d/`, and legacy `/3d/`.

### Step 3.3 — Update links and documentation

- Files: client-link helpers/tests, web and 3D apps, workflows, package AGENTS/README files, root README, preview/E2E defaults
- Change all primary/optional labels and paths while keeping explicit alternate-client access.
- Acceptance: no active code or release documentation describes 2D as the production default.

## Phase 4 — Verification and completion

**Goal**: Prove behavior and leave the feature branch coherent.

### Step 4.1 — Add focused tests

- Cover URL construction, exact snapshot ordering, explicit auto-resume, ordinary home behavior, and root/`2d` link generation.
- Acceptance: tests fail without the handoff and default-routing changes.

### Step 4.2 — Verify

- Commands: targeted Vitest suites for `web` and `web-3d`, package typechecks, `scripts/assemble-pages.sh`, and Pages-layout checks.
- Acceptance: all selected checks pass; query-boundary audit is run if gameplay selectors are touched.

### Step 4.3 — Complete and commit

- Tick every item, set `status: completed`, update the plan index, and commit implementation plus plan.
- Acceptance: clean feature branch with one coherent commit and no generated artifacts staged.

## References

- [Root AGENTS.md](../../AGENTS.md)
- [Web AGENTS.md](../../packages/web/AGENTS.md)
- [3D AGENTS.md](../../packages/web-3d/AGENTS.md)
- [Plan 055 — 3D Isometric Client](./055-3d-isometric-client.md)
- [Plan 054 — Unified 2D & 3D Web Frontend](./054-unified-2d-3d-web-frontend.md)

## Changelog

- 2026-12-30 — created and started after tracing shared IndexedDB persistence, session startup, client links, and Pages assembly.
- 2026-12-30 — completed: explicit exact-save handoff, 3D-root/2D-optional routing, legacy redirect, tests and deployment verification.
- 2026-12-30 — review follow-up: require an exact durable read-back before navigation, keep a failed source session open with
  an actionable notice, compose dev clients on one origin, verify shared root SEO/PWA assets, and add assembled-site browser
  handoff coverage in both directions.
