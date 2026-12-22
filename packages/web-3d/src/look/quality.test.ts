import { describe, expect, it } from "vitest";
import {
  FrameContinuity,
  QUALITY_TIERS,
  STEP_DOWN_FACTOR,
  STEP_UP_COOLDOWN_MS,
  STEP_UP_FACTOR,
  STEP_UP_PROBATION_MS,
  applyEffectOverrides,
  applyReducedMotion,
  createGovernorState,
  governTier,
  initialTierFor,
  maxAutoTierFor,
  qualitySettingsFor,
  stepTier,
} from "./quality";

describe("quality tier table", () => {
  it("gets strictly more expensive from low to high", () => {
    const [low, medium, high] = QUALITY_TIERS.map(qualitySettingsFor) as [
      ReturnType<typeof qualitySettingsFor>,
      ReturnType<typeof qualitySettingsFor>,
      ReturnType<typeof qualitySettingsFor>,
    ];
    expect(low.shadowMapSize).toBeLessThan(medium.shadowMapSize);
    expect(medium.shadowMapSize).toBeLessThan(high.shadowMapSize);
    expect(low.dprCap).toBeLessThan(medium.dprCap);
    expect(medium.dprCap).toBeLessThan(high.dprCap);
    expect(low.bloomResolutionScale).toBeLessThanOrEqual(medium.bloomResolutionScale);
    expect(medium.bloomResolutionScale).toBeLessThanOrEqual(high.bloomResolutionScale);
  });

  it("switches every post effect off on the low tier (no composer at all) and ambient life off", () => {
    const low = qualitySettingsFor("low");
    expect(low).toMatchObject({ postprocessing: false, ao: false, tiltShift: false, bloom: false, smaa: false, lut: false });
    expect(low.ambientLife).toBe(false);
  });

  it("keeps tilt-shift for the high tier only and half-resolution AO below it", () => {
    expect(qualitySettingsFor("medium").tiltShift).toBe(false);
    expect(qualitySettingsFor("high").tiltShift).toBe(true);
    expect(qualitySettingsFor("medium").aoHalfRes).toBe(true);
    expect(qualitySettingsFor("high").aoHalfRes).toBe(false);
  });

  it("uses power-of-two shadow maps", () => {
    for (const tier of QUALITY_TIERS) {
      const size = qualitySettingsFor(tier).shadowMapSize;
      expect(size & (size - 1)).toBe(0);
    }
  });
});

describe("tier selection", () => {
  it("starts phones and tablets on low and caps their auto ceiling at medium", () => {
    expect(initialTierFor({ coarsePointer: true })).toBe("low");
    expect(maxAutoTierFor({ coarsePointer: true })).toBe("medium");
    expect(maxAutoTierFor({ coarsePointer: false })).toBe("high");
  });

  it("starts weak desktops lower", () => {
    expect(initialTierFor({ coarsePointer: false, deviceMemoryGb: 2 })).toBe("low");
    expect(initialTierFor({ coarsePointer: false, hardwareConcurrency: 2 })).toBe("medium");
    expect(initialTierFor({ coarsePointer: false, deviceMemoryGb: 8, hardwareConcurrency: 8 })).toBe("high");
  });

  it("steps one tier at a time and clamps at the ends", () => {
    expect(stepTier("low", -1)).toBe("low");
    expect(stepTier("low", 1)).toBe("medium");
    expect(stepTier("medium", 1)).toBe("high");
    expect(stepTier("high", 1)).toBe("high");
  });
});

describe("accessibility and QA overrides", () => {
  it("removes the tilt-shift blur under prefers-reduced-motion", () => {
    const high = qualitySettingsFor("high");
    expect(applyReducedMotion(high, true).tiltShift).toBe(false);
    expect(applyReducedMotion(high, false)).toBe(high);
    const medium = qualitySettingsFor("medium");
    expect(applyReducedMotion(medium, true)).toBe(medium);
  });

  it("?fx=-ao,-bloom switches single effects off and ignores unknown names", () => {
    const high = qualitySettingsFor("high");
    const out = applyEffectOverrides(high, "?fx=-ao,-bloom,-nonsense,+tilt");
    expect(out.ao).toBe(false);
    expect(out.bloom).toBe(false);
    expect(out.tiltShift).toBe(true);
    expect(applyEffectOverrides(high, "")).toBe(high);
    expect(applyEffectOverrides(high, "?fx=-post").postprocessing).toBe(false);
  });
});

describe("governTier (PerformanceMonitor → tier ladder)", () => {
  it("leaves the tier alone while the pixel ratio can still absorb the load", () => {
    const state = createGovernorState("high", "high");
    expect(governTier(state, 0.5, 0).state).toBe(state);
  });

  it("steps down only once the monitor factor has bottomed out, and restarts the ladder", () => {
    const state = createGovernorState("high", "high");
    const decision = governTier(state, STEP_DOWN_FACTOR, 1000);
    expect(decision.state.tier).toBe("medium");
    expect(decision.resetFactor).toBe(0.5);
    expect(governTier(createGovernorState("low", "high"), 0, 0).state.tier).toBe("low");
  });

  it("steps up when the factor tops out, but never above the ceiling", () => {
    const climbing = governTier(createGovernorState("low", "medium"), STEP_UP_FACTOR, 5000);
    expect(climbing.state.tier).toBe("medium");
    expect(climbing.state.lastStepUpAt).toBe(5000);
    const capped = governTier(climbing.state, 1, 6000);
    expect(capped.state.tier).toBe("medium");
  });

  it("lowers the ceiling when a step up is reversed within the probation window (no oscillation)", () => {
    const up = governTier(createGovernorState("medium", "high"), 1, 10_000).state;
    expect(up.tier).toBe("high");
    const down = governTier(up, 0, 10_000 + STEP_UP_PROBATION_MS - 1).state;
    expect(down.tier).toBe("medium");
    expect(down.ceiling).toBe("medium");
    expect(governTier(down, 1, 200_000).state.tier).toBe("medium");
  });

  it("keeps the ceiling when the step down happens long after the step up", () => {
    const up = governTier(createGovernorState("medium", "high"), 1, 0).state;
    const down = governTier(up, 0, STEP_UP_PROBATION_MS + 1).state;
    expect(down.ceiling).toBe("high");
  });
});

describe("governTier hysteresis and ladder awareness", () => {
  /** The factor sequence drei's monitor really produces (float steps of 0.1 from 0.5). */
  const decline = (steps: number): number => {
    let factor = 0.5;
    for (let i = 0; i < steps; i++) factor = Math.max(0, factor - 0.1);
    return factor;
  };
  const incline = (steps: number): number => {
    let factor = 0.5;
    for (let i = 0; i < steps; i++) factor = Math.min(1, factor + 0.1);
    return factor;
  };

  it("is not fooled by float drift in the monitor's factor (0.2 arrives as 0.20000000000000004, 0.9 as 0.8999999999999999)", () => {
    expect(decline(3)).toBeGreaterThan(STEP_DOWN_FACTOR);
    expect(governTier(createGovernorState("high", "high"), decline(3), 0).state.tier).toBe("medium");
    expect(incline(4)).toBeLessThan(STEP_UP_FACTOR);
    expect(governTier(createGovernorState("low", "high"), incline(4), 0).state.tier).toBe("medium");
  });

  it("waits until the pixel ratio has really hit its floor before lowering the tier, and its cap before raising it", () => {
    const high = createGovernorState("high", "high");
    expect(governTier(high, 0, 0, { atFloor: false, atCap: false }).state).toBe(high);
    expect(governTier(high, 0, 0, { atFloor: true, atCap: false }).state.tier).toBe("medium");
    const low = createGovernorState("low", "high");
    expect(governTier(low, 1, 0, { atFloor: false, atCap: false }).state).toBe(low);
    expect(governTier(low, 1, 0, { atFloor: false, atCap: true }).state.tier).toBe("medium");
  });

  it("does not step back up into the tier it just left until the cooldown has passed", () => {
    const down = governTier(createGovernorState("high", "high"), 0, 5000).state;
    expect(down.tier).toBe("medium");
    expect(governTier(down, 1, 5000 + STEP_UP_COOLDOWN_MS - 1).state).toBe(down);
    expect(governTier(down, 1, 5000 + STEP_UP_COOLDOWN_MS).state.tier).toBe("high");
  });
});

describe("FrameContinuity (on-demand rendering vs PerformanceMonitor)", () => {
  it("is false before enough frames have been seen", () => {
    const c = new FrameContinuity(10, 100);
    for (let i = 0; i < 4; i += 1) c.tick(i * 16);
    expect(c.continuous(70)).toBe(false);
  });

  it("is true while frames arrive back to back", () => {
    const c = new FrameContinuity(10, 100);
    for (let i = 0; i < 12; i += 1) c.tick(i * 16);
    expect(c.continuous(12 * 16)).toBe(true);
  });

  it("is false after an idle gap (the verdict of a demand-driven pause must not lower quality)", () => {
    const c = new FrameContinuity(10, 100);
    for (let i = 0; i < 12; i += 1) c.tick(i * 16);
    expect(c.continuous(12 * 16 + 5000)).toBe(false);
  });

  it("is false for genuinely slow continuous frames only when their median gap exceeds the threshold", () => {
    const c = new FrameContinuity(10, 100);
    for (let i = 0; i < 12; i += 1) c.tick(i * 150);
    expect(c.continuous(12 * 150)).toBe(false);
  });
});
