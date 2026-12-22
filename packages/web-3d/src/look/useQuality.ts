import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAdaptiveDpr } from "../engine/adaptiveDpr.js";
import { DPR_MIN } from "../engine/dpr.js";
import { districtQuality } from "../scenes/district/quality.js";
import {
  FrameContinuity,
  applyEffectOverrides,
  applyReducedMotion,
  createGovernorState,
  governTier,
  qualitySettingsFor,
  type GovernorState,
  type QualitySettings,
  type QualityTier,
} from "./quality";
import { effectiveTier, getLookSettings, useLookSettings, type LookSettings } from "./lookSettings";

/** True when the user asked the OS for reduced motion. Updates live. */
export function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent): void => setReduced(event.matches);
    list.addEventListener?.("change", onChange);
    return () => list.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export interface PerformanceChange {
  factor: number;
}

export interface QualityState {
  look: LookSettings;
  tier: QualityTier;
  /** Tier table after accessibility overrides. */
  settings: QualitySettings;
  reducedMotion: boolean;
  dpr: number;
  /** Pass to drei `<PerformanceMonitor onChange>` — adapts the pixel ratio, then the tier (auto mode). */
  onPerformanceChange: (api: PerformanceChange) => void;
  /**
   * Call once per rendered frame, after it rendered, with whether another frame was already requested (see
   * `FrameContinuity`), so verdicts from idle (on-demand) periods are ignored while slow continuous rendering still counts.
   */
  onFrame: (nowMs: number, requestedNext: boolean) => void;
}

/**
 * Quality tiers for the canvas (#153): resolves the persisted preference (auto / manual) to a tier, applies reduced motion,
 * connects the district's ambient-life switch, and unifies drei's `PerformanceMonitor` with the tier ladder:
 * the monitor's factor first lowers the pixel ratio; once that bottoms out the tier steps down (and back up when there is
 * headroom). See `governTier` for the oscillation guard.
 */
export function useQuality(): QualityState {
  const look = useLookSettings();
  const reducedMotion = usePrefersReducedMotion();
  const tier = effectiveTier(look);
  const settings = useMemo(
    () => applyEffectOverrides(applyReducedMotion(qualitySettingsFor(tier), reducedMotion), globalThis.location?.search ?? ""),
    [tier, reducedMotion],
  );
  const adaptive = useAdaptiveDpr(settings.dprCap);

  useEffect(() => {
    districtQuality.set(settings.ambientLife ? "normal" : "low");
  }, [settings.ambientLife]);

  const governor = useRef<GovernorState | null>(null);
  const continuity = useRef(new FrameContinuity());
  const lastGoodFactor = useRef(0.5);
  const lookRef = useRef(look);
  lookRef.current = look;

  // Manual mode (or a tier chosen in the UI) restarts the governor from the current tier.
  useEffect(() => {
    governor.current = createGovernorState(effectiveTier(lookRef.current), getLookSettings().autoCeiling);
  }, [look.quality]);

  const adaptiveRef = useRef(adaptive);
  adaptiveRef.current = adaptive;
  const { onPerformanceChange: setFactor } = adaptive;
  const onPerformanceChange = useCallback(
    (api: PerformanceChange) => {
      const now = performance.now();
      if (!continuity.current.continuous(now)) {
        // An idle on-demand period reads as a very low frame rate: ignore the verdict and undo the monitor's step.
        api.factor = lastGoodFactor.current;
        return;
      }
      lastGoodFactor.current = api.factor;
      // The pixel ratio the judged window was rendered at (this render's `dpr` state is what the monitor measured).
      const { dpr: windowDpr, cap: windowCap } = adaptiveRef.current;
      const current = lookRef.current;
      if (current.quality === "auto") {
        const state = governor.current ?? createGovernorState(current.autoTier, getLookSettings().autoCeiling);
        const decision = governTier(state, api.factor, now, {
          atFloor: windowDpr <= DPR_MIN,
          atCap: windowDpr >= windowCap,
        });
        governor.current = decision.state;
        if (decision.state.tier !== current.autoTier) {
          getLookSettings().set({ autoTier: decision.state.tier });
          if (decision.resetFactor !== undefined) {
            api.factor = decision.resetFactor;
            lastGoodFactor.current = decision.resetFactor;
          }
        }
      }
      // After the tier decision, so a tier change restarts the pixel-ratio ladder at once instead of one monitor window later
      // (which would render the new tier at the old factor's extreme: floor DPR after a step down, ceiling DPR after a step up).
      setFactor(api);
    },
    [setFactor],
  );

  const onFrame = useCallback((nowMs: number, requestedNext: boolean) => continuity.current.tick(nowMs, requestedNext), []);

  return { look, tier, settings, reducedMotion, dpr: adaptive.dpr, onPerformanceChange, onFrame };
}
