---
name: Rack Build Palette
description: Strategy-game style rack placement — pick a rack type from a compact icon bar first, then keep placing it slot by slot (2D and 3D).
status: completed
created: 2026-12-22
updated: 2026-12-22
owner: web, web-3d
---

## Progress

- [x] **Phase 1 — game-logic query + shared palette + 2D floor**
  - [x] 1.1 `rackPlacementBlocker(datacenter, spec)` query in game-logic (+ tests, server-go bundle if it changes)
  - [x] 1.2 `--rack-compute|memory|storage|gpu` tokens (2D + sunny) used by every per-kind colour
  - [x] 1.3 `RackPalette` component (icons, tooltip, keyboard, touch, blocked state)
  - [x] 1.4 `FloorView` / `Grid` / `Slot` build mode; delete `RackPicker`
  - [x] 1.5 2D tutorial copy, web unit tests
- [x] **Phase 2 — 3D hall**
  - [x] 2.1 `interactionStore.build` replaces `placement`; `routePick`, `planHighlights` (ghost follows hover)
  - [x] 2.2 `BuildPalette` HUD host replaces `PlacementPanel`; layout on desktop and phones
  - [x] 2.3 Right-click / Esc cancel, `SelectionList` keyboard flow, tutorial and controls copy, unit tests
- [x] **Phase 3 — e2e, visual baselines, docs**
  - [x] 3.1 Update e2e specs and scripts that used the picker; add palette audits (2D and 3D, phones)
  - [x] 3.2 Regenerate visual baselines in docker
  - [x] 3.3 AGENTS.md / README / performance docs

## Phase 1 notes (for Phases 2 and 3)

- `RackPalette` props: `datacenter`, `armedSpecId`, `onArm`, `notice?`, `attention?`, `className?`. Auto-stop, Esc and `B`
  live inside it (window listeners in the capture phase; Esc is `preventDefault`ed only while armed).
- `@datacenter-tycoon/web/ui/floor/placeRack` exports `placeRack`, `usePlaceRack`, `checkRackPlacement` (same arguments as
  3D's `slotLegality`), `rackBuildBlocks` and `FAILURE_MESSAGES`.
- The palette root is a size container (`container-type: inline-size`), so its host must give it a definite width
  (stretch it, or set `width`); in a shrink-to-fit box it collapses to zero. Four groups in one line need ≥ 820 px,
  otherwise it is one scrolling row (2×2 from 440 px only on screens ≥ 900 px tall).
- The host clears `notice` when the armed type changes or a placement succeeds, and bumps `attention` for "pick first".
- 2D layout: on the floor tab, windows 521–820 px tall cap the datacenter header (it scrolls); 520 px and shorter scroll
  the whole view with a sticky bar, as phones do. (Phase 1 drew that line at 680 px; review moved it, because a laptop
  browser then had the wide hall's horizontal scrollbar below the last row.)
- e2e (3.1): `storage/indexeddb-saves.spec.ts` still looks for "click to install rack" (slot labels now end with
  "pick a rack from the build bar" / "place <rack name>"). Playwright treats `aria-disabled` icons as disabled, so
  clicking a blocked one needs `force: true`.

## Phase 2 notes (for Phase 3)

- Store (`web-3d/src/interaction/interactionStore.ts`): `build`, `placed`, `attention`; `arm` / `disarm` / `askToPickRack` /
  `requestPlacement` / `onPlacementRequest` / `confirmPlacement`. `window.__web3dInteraction` (`?debug=1`) exposes it, so a spec
  can arm with `arm("dc-id", "C1")`. `openPlacement` and `placement` are gone.
- Test ids: `build-palette` (the dock), `rack-palette`, `[data-spec-id]`, `selection-status`; `hud` has `data-scene`.
  `placement-panel` is gone.
- Beyond the plan: the roof is lifted while a rack is armed (`liftHallRoof`), because a portrait phone arrives in the hall
  with the roof on and a tap would have filled a slot nobody could see. The hover is picked again when the hall or camera
  changes under a resting pointer.
- e2e (3.1): `touch/mobile-audit.spec.ts` ("hall: rack picker…") still calls `openPlacement` and looks for `placement-panel`;
  `build-loop.e2e.mjs` still drives the `INSTALL RACK` modal. The hall visual baselines change (the bar is on screen; short
  screens show the overlay switcher icon-only).

## Phase 3 notes (and review fixes)

- The hall dock lives in `web-3d/src/hud/build-bar/`. It was first written to `hud/build/`, which the root `.gitignore`
  (`build/`) silently kept out of the commits.
- Review fixes: held Enter / Space places one rack; Control + click on a Mac is a right click; bar messages clear once
  unblocked and do not follow the player to another datacenter; the last rack of a run is still announced.
- e2e helpers: `web-3d/e2e/support/build.ts`.

## Overview

Today the player clicks an empty slot, a large modal of rack cards opens, one card is clicked, one rack is placed, and the
modal closes. Filling a hall repeats that for every slot. This plan inverts the flow to the one strategy games use:

1. A small always-visible **build bar** shows every rack product as an icon (C0–C3, M0–M3, S0–S3, G0–G3).
2. Hovering (or focusing) an icon shows its specs in a tooltip. Nothing else takes screen space.
3. Clicking an icon **arms** it. Each click on an empty slot then places one rack, and the type stays armed.
4. Esc, right-click, or clicking the armed icon again stops building.

## Architecture

```mermaid
flowchart LR
    GL[game-logic: canPlaceRack, rackPlacementBlocker] --> P[web: RackPalette]
    P -->|armedSpecId| F[2D FloorView / Slot]
    P -->|interactionStore.build| H[3D hall: routePick + planHighlights]
    F --> C[PlaceRack command]
    H --> C
```

### Rules shared by both clients

- **Legality** comes from game-logic only. `canPlaceRack` depends on the slot only for `out_of_bounds` / `slot_taken`; everything
  else is the same for the whole datacenter. `rackPlacementBlocker(datacenter, spec): PlacementFailureReason | "no_free_slot" | null`
  answers "could this rack go anywhere here?", so a consumer never loops over slots.
- **Affordability** is `cash >= spec.capexCost` (as before).
- **One shared placing function** in `packages/web/src/ui/floor/` (legality + affordability check, dispatch with
  `nextRackPlacementId()`, click sound) used by 2D and 3D, returning ok or a human reason. One `FAILURE_MESSAGES` map (today it is
  duplicated in `web-3d/src/interaction/placement.ts`).
- **Blocked icons** (cannot afford, or a blocker) are dimmed and `aria-disabled` but stay hoverable/focusable; the tooltip says why.
  Clicking one does not arm it; the reason shows in the status line. A lock/slash cue, not only opacity.
- **Auto-stop:** if the armed type becomes blocked (cash ran out, power/cooling cap reached, hall full) it disarms and the status
  line says why. A rack that still fits stays armed after every placement.
- **Clicking an empty slot with nothing armed** does not open anything: the status line says "Pick a rack from the build bar first"
  and the bar pulses briefly (no animation with reduced motion).
- Leaving the datacenter / hall disarms.

### Look

- One icon per product, 44–48 px: an inline SVG glyph per kind (chip, RAM stick, disk stack, GPU card with fan), the code ("C2") in
  text, and tier pips. The four kinds are separate groups with a small caption. Colour is never the only cue.
- Colours follow the 3D rack LEDs (`ledCompute` blue, `ledMemory` purple, `ledStorage` green, `ledGpu` amber). Before this plan compute and
  memory were two blues, and 2D memory/storage did not match 3D. New tokens `--rack-*`, tuned per theme for AA text contrast.
- Tooltip: name, main capacity, power, heat, bandwidth, maintenance, price, block reason. It stays inside the viewport,
  never takes pointer events, and never covers the bar.
- Armed: strong outline + raised, `aria-pressed="true"`. The status line reads "Placing C1 · $50,000 each · Esc to stop".
- Phones: one horizontally scrolling row (edge fade shows there is more). There is no hover, so arming shows a one-line spec summary above
  the bar with a ✕ stop button (≥ 44 px).

### 2D floor

`FloorView` owns `armedSpecId`. While armed, empty slots take the kind colour and a hovered/focused empty slot shows a translucent ghost of
the rack. The bar docks at the bottom of the floor view and stays visible while the grid scrolls. Windowed floors must keep working.

### 3D hall

`InteractionState.build: { datacenterId; specId } | null` replaces `placement`. The ghost follows `hover` (a `slot` pick), green when
placeable and red when not. A click on a slot places; a click on a rack while armed says "Slot is already occupied" (no inspector); a click on
nothing keeps the type armed. Right-click without dragging and Esc cancel; right-drag still pans. The bar is not modal: the camera keeps working.

## References

- `packages/web/src/ui/floor/*`, `packages/web-3d/src/interaction/*`, `packages/web-3d/src/hud/placement/*`
- Archive plan 024 (click is commit)
