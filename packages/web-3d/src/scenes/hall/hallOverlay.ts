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
import { FLOOR_BASE, type HallFloor } from "./hallFloor";

export type HallOverlayMode = "none" | "power" | "thermal" | "network" | "health";
export const HALL_OVERLAY_MODES: readonly HallOverlayMode[] = ["none", "power", "thermal", "network", "health"];

/** How strongly an overlay replaces the rack's own colours (the LEDs stay readable underneath). */
export const OVERLAY_MIX = 0.88;

type OverlayKey = Exclude<HallOverlayMode, "none">;

const RAMP_STOPS: Readonly<Record<OverlayKey, readonly string[]>> = {
  power: ["#3fbf7f", "#ffd24a", "#ff5a3c"],
  thermal: ["#4aa3ff", "#ffd24a", "#ff3b2b"],
  network: ["#7a5cff", "#35c4ff", "#b6ffe8"],
  health: ["#ff3b2b", "#ffb21f", "#3fbf7f"],
};

const rampColors: Record<OverlayKey, Color[]> = {
  power: RAMP_STOPS.power.map((c) => new Color(c)),
  thermal: RAMP_STOPS.thermal.map((c) => new Color(c)),
  network: RAMP_STOPS.network.map((c) => new Color(c)),
  health: RAMP_STOPS.health.map((c) => new Color(c)),
};

export interface HallOverlayLegend {
  mode: HallOverlayMode;
  label: string;
  /** What the colours mean, one line. */
  description: string;
  low: string;
  high: string;
  /** CSS colour stops (sRGB hex) low → high; empty for `none`. */
  stops: readonly string[];
}

const LEGENDS: Readonly<Record<HallOverlayMode, Omit<HallOverlayLegend, "mode" | "stops">>> = {
  none: { label: "Normal", description: "Racks by kind, LEDs by activity.", low: "", high: "" },
  power: { label: "Power", description: "Billed power draw per rack.", low: "Idle", high: "Full draw" },
  thermal: { label: "Thermal", description: "Heat output per rack, scaled by activity.", low: "Cool", high: "Hot" },
  network: { label: "Network", description: "Bandwidth per rack.", low: "Light", high: "Heavy" },
  health: { label: "Health", description: "Failure risk; repairing racks are red.", low: "Failing", high: "Healthy" },
};

export function overlayLegend(mode: HallOverlayMode): HallOverlayLegend {
  return { mode, ...LEGENDS[mode], stops: mode === "none" ? [] : RAMP_STOPS[mode] };
}

/** The normalised 0–1 value of `mode` for a rack, straight from the RenderModel overlay values. */
export function overlayValueOf(mode: HallOverlayMode, values: RackOverlayValues | undefined): number | undefined {
  if (mode === "none" || !values) return undefined;
  return values[mode];
}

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
