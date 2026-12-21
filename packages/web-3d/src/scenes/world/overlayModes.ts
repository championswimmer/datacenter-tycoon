/**
 * Region data overlay modes (#126): which per-region number tints / extrudes the map, how it is formatted (the same
 * formats as the 2D `RegionTable` / `RegionPanel`) and how it maps to a good → bad colour ramp. Pure; the values come from
 * `Region` / `RenderRegion` objects that the store selectors and the RenderModel already derive.
 */
import type { SwatchName } from "../../render/palette";

export type OverlayMode = "none" | "powerCost" | "staffWage" | "taxRate" | "powerRemaining" | "staffRemaining";

/** Structural subset shared by game-logic `Region` and the RenderModel's `RenderRegion`. */
export interface OverlayRegion {
  powerCostPerKwh: number;
  staffWage: number;
  taxRate: number;
  totalPowerAvailable: number;
  powerUsed: number;
  totalStaffAvailable: number;
  staffUsed: number;
}

export interface OverlayModeInfo {
  id: Exclude<OverlayMode, "none">;
  label: string;
  /** Short label for the compact switcher. */
  short: string;
  /** True when a bigger number is the worse one for the player (costs); false for remaining capacity. */
  higherIsWorse: boolean;
  value(region: OverlayRegion): number;
  format(value: number): string;
}

function formatPercent(value: number): string {
  const percent = value * 100;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

export const OVERLAY_MODES: readonly OverlayModeInfo[] = [
  {
    id: "powerCost",
    label: "Power cost / kWh",
    short: "Power $",
    higherIsWorse: true,
    value: (r) => r.powerCostPerKwh,
    format: (v) => `$${v.toFixed(3)}`,
  },
  {
    id: "staffWage",
    label: "Labor cost / mo",
    short: "Wages",
    higherIsWorse: true,
    value: (r) => r.staffWage,
    format: (v) => `$${v.toLocaleString()}`,
  },
  {
    id: "taxRate",
    label: "Tax rate",
    short: "Tax",
    higherIsWorse: true,
    value: (r) => r.taxRate,
    format: formatPercent,
  },
  {
    id: "powerRemaining",
    label: "Power remaining",
    short: "Power left",
    higherIsWorse: false,
    value: (r) => r.totalPowerAvailable - r.powerUsed,
    format: (v) => `${v.toLocaleString()} kW`,
  },
  {
    id: "staffRemaining",
    label: "Staff remaining",
    short: "Staff left",
    higherIsWorse: false,
    value: (r) => r.totalStaffAvailable - r.staffUsed,
    format: (v) => v.toLocaleString(),
  },
];

export function overlayModeInfo(mode: OverlayMode): OverlayModeInfo | null {
  return OVERLAY_MODES.find((m) => m.id === mode) ?? null;
}

/** Good → bad ramp (palette swatches). Index 0 is the best value, the last the worst. */
export const OVERLAY_RAMP: readonly SwatchName[] = ["ok", "grassLight", "sun", "orange", "repair"];


export interface RegionOverlayEntry {
  value: number;
  /** 0 (best) … 1 (worst) across the regions shown. */
  badness: number;
  /** Ramp step 0…RAMP.length-1. */
  step: number;
  /** 0 (the lowest value shown) … 1 (the highest), whatever is better; the middle (0.5) when every value is equal. */
  position: number;
}

export interface OverlayScale {
  mode: OverlayModeInfo;
  min: number;
  max: number;
  entries: Map<string, RegionOverlayEntry>;
}

/** Normalises one mode across regions: min–max scaled, flipped for "remaining" modes so 1 is always the worst. */
export function computeOverlayScale(
  mode: OverlayMode,
  regions: ReadonlyMap<string, OverlayRegion> | ReadonlyArray<readonly [string, OverlayRegion]>,
): OverlayScale | null {
  const info = overlayModeInfo(mode);
  if (!info) return null;
  const list = regions instanceof Map ? [...regions.entries()] : [...regions];
  if (list.length === 0) return null;
  const values = list.map(([id, region]) => [id, info.value(region)] as const);
  const min = Math.min(...values.map(([, v]) => v));
  const max = Math.max(...values.map(([, v]) => v));
  const span = max - min;
  const entries = new Map<string, RegionOverlayEntry>();
  for (const [id, value] of values) {
    const t = span > 0 ? (value - min) / span : 0.5;
    const badness = info.higherIsWorse ? t : 1 - t;
    const step = Math.min(OVERLAY_RAMP.length - 1, Math.round(badness * (OVERLAY_RAMP.length - 1)));
    entries.set(id, { value, badness, step, position: t });
  }
  return { mode: info, min, max, entries };
}
