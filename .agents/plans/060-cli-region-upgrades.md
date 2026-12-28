---
name: CLI region upgrades
description: View and buy region-wide power and network upgrades from the dct CLI and TUI.
status: completed
created: 2026-12-28
updated: 2026-12-28
owner: cli
---

## Progress

- [x] **Phase 1 — One-shot commands**
  - [x] 1.1 `dct region upgrade [regionId]` and `dct region upgrade apply <regionId> <trackId> [level]`
  - [x] 1.2 Show upgrades and live power price in `region lots`, `ls datacenters`, `dc build`
- [x] **Phase 2 — TUI**
  - [x] 2.1 Regions tab, `u` shortcut, `region` in palette autocomplete
  - [x] 2.2 Live power price in the catalog tab
- [x] **Phase 3 — Docs and verification**
  - [x] 3.1 Help text and README
  - [x] 3.2 Tests, build, typecheck, query audit, end-to-end run with an isolated data directory

## Overview

Plan 059 added region upgrades to `game-logic` and both web clients and left the CLI command out of scope. This adds it.

## Architecture

```mermaid
flowchart LR
    Cmd[dct region upgrade / TUI Regions tab] --> Query[regionUpgradeSummaries]
    Cmd --> Client[DctClient.dispatch]
    Client --> Daemon[reduce UpgradeRegion]
    Daemon --> Journal[(verified run journal)]
```

The command mirrors `dct dc upgrade`. The daemon protocol needs no new method: `UpgradeRegion` is an ordinary `Action`,
already listed in `LEADERBOARD_VERIFICATION_ACTION_TYPES`. Levels, effects and affordability come from
`regionUpgradeSummaries`.

## Phase 1 — One-shot commands

**Goal**: view and buy upgrades from the shell, with `--json`.

### Step 1.1 — Add the command
- File: `packages/cli/src/commands/region-upgrade.ts`
- Acceptance: buying changes the region; errors keep a `code` in `--json` output.

### Step 1.2 — Surface the effects elsewhere
- Files: `commands/region-lots-view.ts`, `commands/ls.ts`, `daemon/runtime.ts`, `commands/build-dc.ts`
- Acceptance: a tariff purchase changes the printed power price.

## Phase 2 — TUI

**Goal**: the palette shows one status line, so upgrades need a tab to be readable.

### Step 2.1 — Regions tab
- Files: `tui/tabs/regions.ts`, `tui/app.ts`, `tui/layout.ts`, `tui/palette.ts`
- Acceptance: the tab lists each region's levels and `u` pre-fills the buy command.

### Step 2.2 — Catalog tab
- File: `tui/tabs/catalog.ts`
- Acceptance: region prices come from the game's map, not the catalog.

## Phase 3 — Docs and verification

### Step 3.1 — Docs
- Files: `packages/cli/README.md`, `packages/cli/src/cli.ts`
- Acceptance: help and README list the command and keys.

### Step 3.2 — Verify
- Acceptance: build, typecheck, tests and `npm run audit:query-boundary` pass; the built CLI keeps an upgrade across a
  daemon restart.

## References

- [059 — Region utility upgrades](./059-region-utility-upgrades.md)

## Changelog

- 2026-12-28 — created.
- 2026-12-28 — completed. Also fixed `:` and `?` not registering in a real terminal, which hid the command palette.
  Found but left alone: no CLI code path creates an online-eligible run (`createInitialVerifiedRunState` is never called
  with `onlineEligible`), so CLI games are `local-only` and are not submitted.
