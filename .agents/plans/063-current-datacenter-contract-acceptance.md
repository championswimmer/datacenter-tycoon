---
name: Current Datacenter Contract Acceptance
description: Accept a fitting contract directly in the datacenter the player is currently viewing.
status: completed
created: 2026-12-30
updated: 2026-12-30
owner: web, web-3d
---

## Progress

- [x] **Phase 1 — Trace the shared contract flow**
  - [x] 1.1 Identify the canonical contract-fit summary and current datacenter context
- [x] **Phase 2 — Add current-datacenter acceptance**
  - [x] 2.1 Preserve the 2D current datacenter when opening the global contracts route
  - [x] 2.2 Auto-accept fitting contracts in the supplied datacenter and retain the selector as fallback
  - [x] 2.3 Cover fitting, wrong-region, and insufficient-capacity paths in web tests
- [x] **Phase 3 — Wire the 3D hall context**
  - [x] 3.1 Pass the active hall datacenter into the shared contracts page
  - [x] 3.2 Cover one-click acceptance from the 3D contracts dialog
- [x] **Phase 4 — Verify and release**
  - [x] 4.1 Run focused tests, typechecks, and the query-boundary audit
  - [x] 4.2 Review the implementation and prepare the release commit

## Overview

Opening the contracts market from a datacenter currently adds an unnecessary datacenter-choice step even when the viewed datacenter is a valid assignment target. This change preserves a valid current datacenter through the 2D route and the 3D hall dialog, accepting immediately only when the canonical assignment view says that datacenter fits.

The existing datacenter selector remains unchanged as a fallback for contracts that do not fit the current datacenter, including wrong-region and insufficient-capacity cases.

## Architecture

```mermaid
flowchart LR
    Host[2D DC route or 3D hall route] --> Context[currentDatacenterId]
    Context --> Page[ContractsPage]
    Page --> Market[MarketList]
    Market --> Fit{Canonical assignment option fits?}
    Fit -->|yes| Dispatch[AcceptContract in current DC]
    Fit -->|no or unavailable| Selector[Existing datacenter selector]
```

Key decisions:

- `game-logic` remains authoritative for region, fabric, and capacity eligibility; the UI consumes `ContractAssignmentOptionView.fits`.
- The current datacenter is optional UI context, so global contract entry points keep the selector behavior.
- The 2D contracts hash route carries the datacenter id when opened from inside a datacenter.
- The 3D client passes its hall route's datacenter id directly to the shared page without adding scene-specific rules.

## Phase 1 — Trace the shared contract flow

**Goal**: identify the canonical fit query and every host that can provide a current datacenter.

### Step 1.1 — Identify the canonical contract-fit summary and current datacenter context

- Files: `packages/web/src/ui/contracts/MarketList.tsx`, `packages/web/src/store/selectors.ts`, `packages/web-3d/src/hud/HudPanelHost.tsx`
- Trace the existing accept action, assignment options, and 2D/3D current route shapes.
- Acceptance: the implementation can consume an existing `fits` result and does not duplicate assignment rules.

## Phase 2 — Add current-datacenter acceptance

**Goal**: make acceptance one click for a fitting current datacenter while preserving all existing fallbacks.

### Step 2.1 — Preserve the 2D current datacenter when opening the global contracts route

- Files: `packages/web/src/router/hashRouter.ts`, `packages/web/src/ui/shell/Shell.tsx`, `packages/web/src/ui/topbar/TopBar.tsx`, `packages/web/src/ui/left-rail/DatacenterList.tsx`
- Carry an optional datacenter id in the contracts route when the player opens Contracts from a datacenter.
- Preserve direct `#/contracts` behavior without context.
- Acceptance: route serialization round-trips contextual and global contracts routes.

### Step 2.2 — Auto-accept fitting contracts in the supplied datacenter and retain the selector as fallback

- Files: `packages/web/src/ui/contracts/ContractsPage.tsx`, `packages/web/src/ui/contracts/MarketList.tsx`
- Forward `currentDatacenterId` into the market list.
- Dispatch `AcceptContract` immediately only when that datacenter's existing assignment option has `fits: true`.
- Otherwise open the existing selector.
- Acceptance: fitting current datacenters skip the selector; blocked and unknown current datacenters do not.

### Step 2.3 — Cover fitting, wrong-region, and insufficient-capacity paths in web tests

- Files: contract UI and router tests under `packages/web/src`
- Test contextual and global routes plus one-click acceptance and selector fallback.
- Acceptance: focused web tests pass.

## Phase 3 — Wire the 3D hall context

**Goal**: reuse the shared behavior when the contracts dialog opens over a 3D hall.

### Step 3.1 — Pass the active hall datacenter into the shared contracts page

- File: `packages/web-3d/src/hud/HudPanelHost.tsx`
- Supply the hall datacenter id to `ContractsPage`; omit it on world and district routes.
- Acceptance: 3D typechecks without introducing rules into the render layer.

### Step 3.2 — Cover one-click acceptance from the 3D contracts dialog

- File: `packages/web-3d/src/hud/hudPanels.test.tsx`
- Verify a fitting contract accepts into the active hall on the first click and the selector is not shown.
- Acceptance: focused web-3d tests pass.

## Phase 4 — Verify and release

**Goal**: ship the UX update without regressing shared query boundaries or client builds.

### Step 4.1 — Run focused tests, typechecks, and the query-boundary audit

- Commands:
  - `npm run test -w @datacenter-tycoon/web -- --run src/ui/contracts/MarketList.test.tsx src/ui/contracts/ContractsPage.test.tsx src/router/hashRouter.test.ts`
  - `npm run test -w @datacenter-tycoon/web-3d -- --run src/hud/hudPanels.test.tsx`
  - `npm run typecheck -w @datacenter-tycoon/web`
  - `npm run typecheck -w @datacenter-tycoon/web-3d`
  - `npm run audit:query-boundary`
- Acceptance: all commands exit 0.

### Step 4.2 — Review the implementation and prepare the release commit

- Review the branch diff for unrelated changes and cross-client consistency.
- Confirm the canonical fit query is the only source of acceptance eligibility.
- Acceptance: the final diff is ready to commit and publish.

## References

- [024 — Web Start Screen and One-Click Actions](./archive/024-web-start-screen-and-one-click-actions.md)
- [035 — Shared Gameplay Query Surface](./archive/035-shared-gameplay-query-surface.md)
- [AGENTS.md](../../AGENTS.md)

## Changelog

- 2026-12-30 — created and started after tracing the shared contract assignment flow.
- 2026-12-30 — implemented the 2D route context, shared one-click acceptance, 3D hall/handoff context, and regression coverage.
