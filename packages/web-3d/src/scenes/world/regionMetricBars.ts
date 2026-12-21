/**
 * Region metric bars (#178): per region, one horizontal bar per data overlay metric (power cost, wages, tax, power and
 * staff remaining). A longer bar is a higher value; the colour runs green (better for the player) → amber → red (worse).
 * Pure (no three.js, no DOM). The numbers come from `computeOverlayScale`, so the bars always agree with the data
 * overlays and the legend; nothing here recomputes a game value.
 */
import { computeOverlayScale, OVERLAY_MODES, type OverlayModeInfo, type OverlayRegion } from "./overlayModes";

export type RegionMetricId = OverlayModeInfo["id"];

/** The shortest a bar may be (fraction of the full width), so the smallest value is still visibly a bar. */
export const MIN_BAR_LENGTH = 0.12;

/** Two-character metric tags drawn at the start of each bar row, so colour is never the only signal. */
export const METRIC_GLYPHS: Readonly<Record<RegionMetricId, string>> = {
  powerCost: "P$",
  staffWage: "W$",
  taxRate: "Tx",
  powerRemaining: "Pw",
  staffRemaining: "St",
};

/** Plain-language names for the legend key, next to each tag. */
export const METRIC_KEY_NAMES: Readonly<Record<RegionMetricId, string>> = {
  powerCost: "power cost",
  staffWage: "wages",
  taxRate: "tax",
  powerRemaining: "power left",
  staffRemaining: "staff left",
};

export interface RegionMetricBar {
  id: RegionMetricId;
  /** Tag drawn next to the bar (`P$`, `W$`, `Tx`, `Pw`, `St`). */
  short: string;
  /** Full metric name (the overlay's label). */
  label: string;
  value: number;
  /** The overlay's own formatting of `value` (same as the RegionTable). */
  formatted: string;
  /** MIN_BAR_LENGTH … 1: longer is a higher value, min–max across the regions shown (0.5 when all are equal). */
  length: number;
  /** 0 (best) … 1 (worst). */
  badness: number;
  /** CSS colour of the bar: continuous green → amber → red from `badness`. */
  color: string;
  /** "Power cost / kWh: $0.082" — for tooltips and accessible names. */
  title: string;
}

/** Colour stops (best → worst): grass green, sun amber, berry red. Chosen to read on the dark label chip and the cream UI. */
const RAMP_STOPS: readonly (readonly [number, number, number])[] = [
  [58, 178, 84],
  [244, 190, 38],
  [226, 62, 52],
];

/** Continuous green → amber → red as a CSS colour for a badness of 0 (best) … 1 (worst). */
export function badnessColor(badness: number): string {
  const t = Math.min(1, Math.max(0, Number.isFinite(badness) ? badness : 0.5)) * (RAMP_STOPS.length - 1);
  const i = Math.min(RAMP_STOPS.length - 2, Math.floor(t));
  const f = t - i;
  const a = RAMP_STOPS[i]!;
  const b = RAMP_STOPS[i + 1]!;
  const channel = (k: 0 | 1 | 2): number => Math.round(a[k] + (b[k] - a[k]) * f);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

/** Bar length for a normalised position (0 = lowest value shown, 1 = highest). */
export function barLength(position: number): number {
  return MIN_BAR_LENGTH + (1 - MIN_BAR_LENGTH) * Math.min(1, Math.max(0, position));
}

/**
 * Bars for every region, in `OVERLAY_MODES` order. Normalised across the regions given (the ones on the map), exactly
 * like the data overlays.
 */
export function computeRegionMetricBars(
  regions: ReadonlyMap<string, OverlayRegion> | ReadonlyArray<readonly [string, OverlayRegion]>,
): Map<string, RegionMetricBar[]> {
  const out = new Map<string, RegionMetricBar[]>();
  for (const mode of OVERLAY_MODES) {
    const scale = computeOverlayScale(mode.id, regions);
    if (!scale) continue;
    for (const [id, entry] of scale.entries) {
      const formatted = mode.format(entry.value);
      const bars = out.get(id) ?? [];
      bars.push({
        id: mode.id,
        short: METRIC_GLYPHS[mode.id],
        label: mode.label,
        value: entry.value,
        formatted,
        length: barLength(entry.position),
        badness: entry.badness,
        color: badnessColor(entry.badness),
        title: `${mode.label}: ${formatted}`,
      });
      out.set(id, bars);
    }
  }
  return out;
}
