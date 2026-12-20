import { useCallback, useState } from "react";
import { clampDpr, dprCapFor, dprForFactor, isCoarsePointerDevice } from "./rendererFactory.js";

export interface AdaptiveDpr {
  /** Pass to `<Canvas dpr={...}>`. */
  dpr: number;
  /** Ceiling for this device (2 desktop, 1.5 mobile). */
  cap: number;
  /** Pass to drei `<PerformanceMonitor onChange={...}>`. */
  onPerformanceChange: (change: { factor: number }) => void;
  /** Manual override (quality tiers, #153). */
  setDpr: (dpr: number) => void;
}

/**
 * Adaptive resolution (#90): the pixel ratio follows drei's `PerformanceMonitor` factor between 1 and the device cap.
 * The pure mapping lives in `dprForFactor` so quality tiers (#153) can reuse it.
 */
export function useAdaptiveDpr(): AdaptiveDpr {
  const cap = dprCapFor(isCoarsePointerDevice());
  const [dpr, setDprState] = useState(() => clampDpr(globalThis.devicePixelRatio ?? 1, cap));
  const onPerformanceChange = useCallback(
    ({ factor }: { factor: number }) => setDprState(dprForFactor(factor, cap)),
    [cap],
  );
  const setDpr = useCallback((value: number) => setDprState(clampDpr(value, cap)), [cap]);
  return { dpr, cap, onPerformanceChange, setDpr };
}
