/**
 * Info overlays (#139): none / power / thermal / network / health.
 *
 * Switching a mode only rewrites per-instance attributes: `overlayColor` + `overlayMix` on the racks (the rack shader's
 * recolour hook) and `instanceColor` on the floor tiles and slot pads. No geometry is rebuilt, no mesh is added, so the
 * draw-call count is identical in every mode.
 *
 * The numbers are `RenderModel.overlays.racks` — normalised from the canonical rack/maintenance views (the same billed
 * power the 2D PowerView sums via `selectDatacenterRackPowerSummary`); this module only maps them to colours.
 */
import { Color } from "three";
import type { RackOverlayValues, RenderRack } from "../../model/types";
import { HALL_OVERLAY_MODES, RAMP_STOPS, overlayLegend, overlayValueOf, type HallOverlayLegend, type HallOverlayMode, type OverlayKey } from "./hallOverlayLegend";
import { FLOOR_BASE, type HallFloor } from "./hallFloor";

// Re-exported: the mode list and legends moved to `hallOverlayLegend.ts` (three-free).
export { HALL_OVERLAY_MODES, overlayLegend, overlayValueOf };
export type { HallOverlayLegend, HallOverlayMode };

/** How strongly an overlay replaces the rack's own colours (the LEDs stay readable underneath). */
export const OVERLAY_MIX = 0.88;

const rampColors: Record<OverlayKey, Color[]> = {
  power: RAMP_STOPS.power.map((c) => new Color(c)),
  thermal: RAMP_STOPS.thermal.map((c) => new Color(c)),
  network: RAMP_STOPS.network.map((c) => new Color(c)),
  health: RAMP_STOPS.health.map((c) => new Color(c)),
};

/** Colour of `value` (0–1) on `mode`'s ramp, written into `target` (linear working space). */
export function overlayRampColor(mode: OverlayKey, value: number, target: Color = new Color()): Color {
  const stops = rampColors[mode];
  const t = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  return target.copy(stops[i]!).lerp(stops[i + 1]!, t - i);
}

const scratch = new Color();

/** Instance attributes of a rack for `mode`: `[r, g, b]` overlay colour and mix. `none` → mix 0. */
export function rackOverlayAttributes(
  mode: HallOverlayMode,
  values: RackOverlayValues | undefined,
): { overlayColor: [number, number, number]; overlayMix: [number] } {
  const value = overlayValueOf(mode, values);
  if (value === undefined || mode === "none") return { overlayColor: [0, 0, 0], overlayMix: [0] };
  overlayRampColor(mode, value, scratch);
  return { overlayColor: [scratch.r, scratch.g, scratch.b], overlayMix: [OVERLAY_MIX] };
}

const NEUTRAL_TILE = new Color("#b9c0c9");
const COLD_TILE = new Color("#6fb3ff");
const HOT_TILE = new Color("#ff7a4a");

/**
 * Recolours the floor for `mode` using instance colours only. Occupied pads take their rack's ramp colour, empty slots
 * stay pale; aisle tiles go neutral (so the racks pop), except in `thermal` where cold aisles turn blue and hot aisles
 * glow by the mean heat of the row they serve.
 */
export function applyFloorOverlay(
  floor: HallFloor,
  mode: HallOverlayMode,
  racks: readonly RenderRack[],
  overlays: ReadonlyMap<string, RackOverlayValues>,
  rows: number,
  positionsPerRow: number,
): void {
  const bySlot = new Map<number, RenderRack>();
  const rowHeat = new Array<number>(rows).fill(0);
  const rowCount = new Array<number>(rows).fill(0);
  for (const rack of racks) {
    bySlot.set(rack.slot.row * positionsPerRow + rack.slot.position, rack);
    rowHeat[rack.slot.row] = (rowHeat[rack.slot.row] ?? 0) + (overlays.get(rack.id)?.thermal ?? 0);
    rowCount[rack.slot.row] = (rowCount[rack.slot.row] ?? 0) + 1;
  }
  if (mode === "none") {
    floor.paintBase((row, position) => bySlot.has(row * positionsPerRow + position));
    return;
  }
  floor.paintPads((row, position, target) => {
    const rack = bySlot.get(row * positionsPerRow + position);
    const value = rack ? overlayValueOf(mode, overlays.get(rack.id)) : undefined;
    if (value === undefined) target.copy(rack ? FLOOR_BASE.padOccupied : FLOOR_BASE.padEmpty).multiplyScalar(0.8);
    else overlayRampColor(mode, value, target);
  });
  floor.paintTiles((tile, target) => {
    target.copy(NEUTRAL_TILE);
    if (mode !== "thermal" || tile.zone === "walkway") return;
    const heat = (rowHeat[tile.row] ?? 0) / Math.max(1, rowCount[tile.row] ?? 0);
    target.lerp(tile.zone === "cold" ? COLD_TILE : HOT_TILE, tile.zone === "cold" ? 0.55 : 0.25 + 0.6 * heat);
  });
}
