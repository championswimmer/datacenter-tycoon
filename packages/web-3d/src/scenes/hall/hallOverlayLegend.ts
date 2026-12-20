/**
 * Hall overlay modes and their legends (#139). Pure data with no three.js, so the HUD's overlay switcher (entry chunk)
 * does not drag the renderer into the first download (#157). Colour ramps for the 3D side live in `hallOverlay.ts`.
 */
import type { RackOverlayValues } from "../../model/types";

export type HallOverlayMode = "none" | "power" | "thermal" | "network" | "health";
export const HALL_OVERLAY_MODES: readonly HallOverlayMode[] = ["none", "power", "thermal", "network", "health"];

export type OverlayKey = Exclude<HallOverlayMode, "none">;

export const RAMP_STOPS: Readonly<Record<OverlayKey, readonly string[]>> = {
  power: ["#3fbf7f", "#ffd24a", "#ff5a3c"],
  thermal: ["#4aa3ff", "#ffd24a", "#ff3b2b"],
  network: ["#7a5cff", "#35c4ff", "#b6ffe8"],
  health: ["#ff3b2b", "#ffb21f", "#3fbf7f"],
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
