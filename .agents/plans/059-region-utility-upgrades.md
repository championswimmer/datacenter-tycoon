---
name: Region utility upgrades
description: Region-wide power and network upgrades, opened by clicking the exchanges and power buildings in the region view. Breaks old saves and starts leaderboard ruleset v2.
status: completed
created: 2026-12-27
updated: 2026-12-27
owner: game-logic
---

## Progress

- [x] **Phase 1 — Game rules**
  - [x] 1.1 Balance, types, `UpgradeRegion` action, query helpers, bandwidth discount
  - [x] 1.2 `SAVE_VERSION` 16, older saves rejected with `OutdatedSaveError`
- [x] **Phase 2 — Leaderboard v2**
  - [x] 2.1 `leaderboard-ruleset-v2`, `UpgradeRegion` verification, drop v1 replay shim
  - [x] 2.2 Server rejects appends to v1 runs; verified board lists only the current ruleset
  - [x] 2.3 Rebuild `jsbridge/bundle.js` and goldens
- [x] **Phase 3 — Clients**
  - [x] 3.1 Shared region utility dialog (web), 2D site-plan tiles
  - [x] 3.2 3D district: exchange / station / substation clicks, keyboard list
  - [x] 3.3 Old-save notice on the start screen and in the CLI

## Overview

The region view already draws a power station, a network exchange and substations, but they do nothing. Clicking them now
opens region-wide upgrades. These change the rules, so this is a hard version break (decided by the owner): old saves no
longer load and verified runs start a new ruleset.

## Architecture

```mermaid
flowchart LR
    Click[station / substation / exchange] --> Dialog[RegionUtilityModal]
    Dialog --> Query[regionUpgradeSummaries]
    Dialog --> Action[UpgradeRegion]
    Action --> Region[(Region.upgrades)]
```

| Track | Building | Effect | Where it is applied |
|---|---|---|---|
| `gridCapacity` | power station, substation | adds kW to the region pool | `Region.totalPowerAvailable` |
| `powerTariff` | power station, substation | cheaper $/kWh | `Region.powerCostPerKwh` |
| `carrierPeering` | network exchange | smaller bandwidth bill | opex, from `Region.upgrades` |

Grid and tariff write the region's own fields, so every existing consumer (bars, tables, overlays, CLI) stays correct.
Levels are bought one at a time. Numbers live in `balance/region-upgrades.ts`. The cooling plant has no upgrades. The
network dialog also shows the existing Regional Fabric.

## Out of scope

A CLI command for buying region upgrades. The CLI only gets the version break.

## Deployment

A `LEADERBOARD_VERIFICATION_RULESET_ID` variable set on the Go service overrides the new default and must be removed or
set to `leaderboard-ruleset-v2`.

## Changelog

- 2026-12-27 — created.
- 2026-12-27 — completed; phone touch coverage in `packages/web-3d/e2e/touch/region-utilities.spec.ts`.
