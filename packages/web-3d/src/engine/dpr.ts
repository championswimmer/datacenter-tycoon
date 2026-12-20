/**
 * Device-pixel-ratio helpers. Pure and three.js-free: the HUD (settings, quality hook) imports them from the entry chunk,
 * so they must not live next to the renderer construction in `rendererFactory.ts` (#157).
 */
export const DPR_CAP_DESKTOP = 2;
export const DPR_CAP_MOBILE = 1.5;
export const DPR_MIN = 1;

/** True on touch-first devices (phones/tablets), which get the lower DPR cap and start on lower quality. */
export function isCoarsePointerDevice(win: Pick<Window, "matchMedia"> | undefined = globalThis.window): boolean {
  if (!win || typeof win.matchMedia !== "function") return false;
  return win.matchMedia("(pointer: coarse)").matches;
}

export function dprCapFor(coarsePointer: boolean): number {
  return coarsePointer ? DPR_CAP_MOBILE : DPR_CAP_DESKTOP;
}

/** Device pixel ratio clamped into `[DPR_MIN, cap]`. */
export function clampDpr(dpr: number, cap: number): number {
  if (!Number.isFinite(dpr)) return DPR_MIN;
  return Math.min(Math.max(dpr, DPR_MIN), Math.max(DPR_MIN, cap));
}

/**
 * Maps a drei `PerformanceMonitor` factor (0 = struggling, 1 = comfortable) to a pixel ratio between `min` and `cap`,
 * quantised to `step` so small fluctuations do not resize the drawing buffer.
 */
export function dprForFactor(factor: number, cap: number, min = DPR_MIN, step = 0.25): number {
  const f = Math.min(1, Math.max(0, Number.isFinite(factor) ? factor : 1));
  const hi = Math.max(min, cap);
  const raw = min + (hi - min) * f;
  const quantised = Math.round(raw / step) * step;
  return Math.min(hi, Math.max(min, quantised));
}
