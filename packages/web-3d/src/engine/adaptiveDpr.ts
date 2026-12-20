import { useCallback, useState } from "react";
import { clampDpr, dprCapFor, dprForFactor, isCoarsePointerDevice } from "./rendererFactory.js";

export interface AdaptiveDpr {
  /** Pass to `<Canvas dpr={...}>`. */
  dpr: number;
  /** Effective ceiling: the device cap (2 desktop, 1.5 mobile) limited by the quality tier's cap. */
  cap: number;
  /** Pass to drei `<PerformanceMonitor onChange={...}>` (or call from the quality governor). */
  onPerformanceChange: (change: { factor: number }) => void;
  /** Manual override. */
  setDpr: (dpr: number) => void;
}

/**
 * Adaptive resolution (#90): the pixel ratio follows drei's `PerformanceMonitor` factor between 1 and the cap. The cap is
 * the device ceiling, lowered further by the active quality tier (#153: low 1.25 / medium 1.5 / high 2), so the monitor,
 * the tier and manual overrides all steer one value. The pure mapping lives in `dprForFactor`.
 */
export function useAdaptiveDpr(tierCap = Number.POSITIVE_INFINITY): AdaptiveDpr {
  const cap = Math.max(1, Math.min(dprCapFor(isCoarsePointerDevice()), tierCap));
  // `null` until the monitor reports: start at the device's own pixel ratio (clamped), not at an arbitrary factor.
  const [factor, setFactor] = useState<number | null>(null);
  const [manual, setManual] = useState<number | null>(null);
  const dpr =
    manual !== null
      ? clampDpr(manual, cap)
      : factor === null
        ? clampDpr(globalThis.devicePixelRatio ?? 1, cap)
        : dprForFactor(factor, cap);
  const onPerformanceChange = useCallback(({ factor: next }: { factor: number }) => {
    setManual(null);
    setFactor(next);
  }, []);
  const setDpr = useCallback((value: number) => setManual(value), []);
  return { dpr, cap, onPerformanceChange, setDpr };
}
