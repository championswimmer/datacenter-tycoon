---
name: World Region Metric Bars
description: Horizontal metric bars (power cost, wages, tax, power and staff remaining) under every region name on the 3D world map — longer is higher, greener is better, redder is worse.
status: started
created: 2026-12-21
updated: 2026-12-21
owner: web-3d
---

> GitHub epic: [#177](https://github.com/championswimmer/datacenter-tycoon/issues/177). Each checklist item is one GitHub issue.
> Parent plan: [055 — 3D Isometric Client](./055-3d-isometric-client.md).

## Progress

- [x] **Region metric bars on the world map** ([#177](https://github.com/championswimmer/datacenter-tycoon/issues/177))
  - [x] #178 Region metric bar data: length by value, green-to-red by goodness (`scenes/world/regionMetricBars.ts`)
  - [x] #179 Label layer: pooled bar block under a label, collision-aware (`labels/labelLayer.ts`, `labelCollisions.ts`)
  - [x] #180 World map: show the bars, active-overlay emphasis, toggle and legend (`worldLabelSpecs.ts`, `OverlaySwitcher.tsx`, `look/lookSettings.ts`)
  - [x] #181 Mobile and visual QA, baselines, docs (`e2e/region-bars.spec.ts`, world baseline, `AGENTS.md`)
  - [ ] Needs real-device verification: bar legibility and tap targets on a physical phone (emulation only so far)

## Overview

The world map shows one number at a time (the data overlays of #126). Comparing regions meant cycling five overlays. This
adds a small **bar chart under each region's name**: one row per overlay metric, drawn on the pooled DOM label. Length is the
value normalised across the regions on the map (a longer bar is a higher number); colour is *goodness* (a green → amber →
red ramp), so a long red bar is an expensive region and a long green bar is a region with lots of capacity left. The row of
the active data overlay is emphasised.

Render layer only: the numbers come from `OVERLAY_MODES` (`value` / `format` / `higherIsWorse`) through `computeOverlayScale`,
so the bars cannot disagree with the overlays or the legend. No game rule lives in `web-3d`.

## Architecture

```mermaid
flowchart LR
    RM[RenderModel regions] --> OS[computeOverlayScale per metric]
    OS --> RB[regionMetricBars: length, badness, colour]
    RB --> WS[worldRegionLabelSpecs: LabelSpec.bars]
    LS[(LookSettings.regionBars)] --> LH[LabelsHost]
    WS --> LH
    LH --> LL[LabelLayer: pooled DOM, bar rows in place]
    LL --> CO[resolveLabelOverlaps: size incl. bars, ladder]
    LL --> HT[hitTest] --> IC[InteractionController.pickAt: tap a label = select its region]
    LS --> OSW[OverlaySwitcher: Bars chip + legend]
```

Key decisions:
- **Length** is min–max across the regions shown, clamped to a visible minimum (12 %); all values equal → the middle (50 %).
- **Colour** is a continuous ramp from `badness` (0 best … 1 worst; flipped for the "remaining" metrics). Not the palette
  steps of the 3D overlay (those are five discrete swatches); the ramp stays readable on the dark label chip and on cream UI.
- **Colour is never the only signal**: length, a two-letter tag per row (`P$ W$ Tx Pw St`), the active row's ring, the value in the
  row's `title`, and the active overlay's value already in the label text. The legend spells the tags out.
- **Pooled DOM**: the bar rows are created once per pooled label element (lazily, the first time it gets bars) and updated in
  place; widths and colours are written only when they change. The layer's `domWrites` counter stays flat for an unchanged set.
  No React nodes per region. Glyphs are drawn by CSS from `data-g`, so a label's `textContent` is still just its text.
- **Collision ladder** (`resolveLabelOverlaps`, `LabelBox.bars`): full text + bars → compact text + bars (both only in place or
  one box up, `barsNudges`) → compact text *without* bars (every nudge as before) → hidden. The collision box is the real one,
  text + bars (`BARS_BLOCK_WIDTH`, `barsBlockHeight(rows)` mirror the CSS), and the HUD clip in `projectLabels` uses it too.
- **Taps**: labels stay `pointer-events: none` so camera gestures (swipe, pinch) never stop at a label. Instead `LabelLayer.hitTest`
  feeds `InteractionController.pickAt` (via `labels/labelHit.ts`) on the world map: a tap or click on a region label — now taller —
  selects its region, like the pin. The tap target did not shrink; it grew.
- **Switch**: `LookSettings.regionBars` (`dctycoon.web3d.look.v1`), a "Bars" chip in the world overlay switcher with a legend
  strip ("Longer = higher · green = better · red = worse" and the tag key).
- **Phone default: off** (`defaultRegionBars`: coarse pointer *and* ≤ 767 px wide). At 390×844 the whole world is ~390 px wide;
  eight 60 px tall labels cannot sit apart, so five of the eight lost their city name and the bars (see QA below). Off, all eight
  keep their full names. Zoomed in (pinch) the bars fit and a phone player can turn them on with the chip. Desktops and tablets: on.

## Phase 1 — Data (#178)

- [x] `OverlayScaleEntry.position` (0…1, 0.5 when equal) added to `computeOverlayScale`, so there is one normalisation
- [x] `regionMetricBars.ts`: `computeRegionMetricBars`, `badnessColor`, `barLength`, `METRIC_GLYPHS`; tests for costs, remaining, equal values, a single region, the minimum length, determinism

## Phase 2 — Label layer (#179)

- [x] `LabelSpec.bars` / `LabelBar`; lazily built rows, in-place updates, `title` listing every value
- [x] `resolveLabelOverlaps`: bars-aware box, ladder, `ResolvedLabel.bars` / `boxWidth` / `boxHeight`
- [x] `LabelLayer.hitTest`
- [x] CSS in `Labels.module.css`: 72 px block, 5 px bars (7 px on the active row), navy chip
- [x] Tests: in-place updates, ladder order, collision size includes the bars, hit test, HUD clip; the 2,000-label perf test still passes

## Phase 3 — World map wiring (#180)

- [x] `worldRegionLabelSpecs(..., { showBars })` emits the rows, `emphasis` on the active overlay
- [x] `LookSettings.regionBars` + `defaultRegionBars`; `LabelsHost` rebuilds on change and asks the engine for a frame (`Engine.requestFrame`)
- [x] `OverlaySwitcher`: Bars chip (`aria-pressed`, filled when on) and `RegionBarsLegend`; the switcher and the contract hints are label occluders (`data-hud-occluder`)
- [x] Tap on a label selects its region (`labels/labelHit.ts`, `InteractionController.pickAt`)
- [x] Chip row: `width: max-content` on the phone overlay panel (the chips used to stack two per row)

## Phase 4 — QA, baselines, docs (#181)

- [x] Screenshots at 1280×800, 390×844 and 360×640 (touch emulation), tiers low / medium / high: labels are DOM, so the tiers only differ in the 3D layer
- [x] `e2e/region-bars.spec.ts` (runs in the visual job): desktop bars / switch / click, phone default-off / chip / swipe pans / tap a label selects / sheet scrolls
- [x] World visual baseline regenerated in Docker (the default desktop shot now has bars)
- [x] `AGENTS.md` world-scene section, README note

## QA notes

- 1280×800: all eight labels carry bars; none are hidden; the active overlay row has a white ring and a thicker bar.
- 390×844 with bars on at the default zoom: three labels keep bars, five lose bars *and* city names (`DUB`, `FRA`, …). Off: all eight keep full names. Hence the phone default.
- 390×844 zoomed in (zoom 2.2) and 360×640: bars fit; the legend drops its tag key on short phones (≤ 700 px tall) so the overlay panel stays below the contract hints chip.
- Touch audit (emulated, `e2e/region-bars.spec.ts`): a swipe that starts on a label still pans the camera, a tap on the bar block opens that region's sheet, the sheet scrolls with a swipe.
- **Needs real-device verification**: physical-phone legibility of the 8 px tags and thumb accuracy on the 7 px rows (they are not tap targets themselves; the whole label is).

## References

- [#126 data overlays](https://github.com/championswimmer/datacenter-tycoon/issues/126), [#145 label layer](https://github.com/championswimmer/datacenter-tycoon/issues/145)
- `packages/web-3d/AGENTS.md` → "World map scene"
