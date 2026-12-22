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
  /** `frames` frames `gapMs` apart, each requesting the next; returns the time of the last one. */
  function chain(c: FrameContinuity, start: number, frames: number, gapMs: number): number {
    for (let i = 0; i < frames; i += 1) c.tick(start + i * gapMs, true);
    return start + (frames - 1) * gapMs;
  }

  it("is false before a full window of back-to-back frames has been seen", () => {
    const c = new FrameContinuity(1000, 3000);
    const last = chain(c, 0, 20, 16);
    expect(c.continuous(last + 16)).toBe(false);
  });

  it("is true while frames keep requesting their successors", () => {
    const c = new FrameContinuity(1000, 3000);
    const last = chain(c, 0, 100, 16);
    expect(c.continuous(last + 16)).toBe(true);
  });

  it("is true for slow frames too: a 5 fps device that keeps rendering is not idle", () => {
    const c = new FrameContinuity(1000, 3000);
    const last = chain(c, 0, 20, 200);
    expect(c.continuous(last + 200)).toBe(true);
  });

  it("is false once the frame loop stopped (the last frame requested nothing), however long the chain was", () => {
    const c = new FrameContinuity(1000, 3000);
    const last = chain(c, 0, 100, 16);
    c.tick(last + 16, false);
    expect(c.continuous(last + 32)).toBe(false);
    expect(c.continuous(last + 5000)).toBe(false);
  });

  it("starts a new chain after an idle gap: a frame woken by an event is not part of the previous burst", () => {
    const c = new FrameContinuity(1000, 3000);
    let last = chain(c, 0, 100, 16);
    c.tick(last + 16, false);
    last += 5000;
    c.tick(last, true); // woken by a click: first frame of a new chain
    for (let i = 1; i < 10; i += 1) c.tick(last + i * 16, true);
    expect(c.continuous(last + 10 * 16)).toBe(false);
    chain(c, last, 100, 16);
    expect(c.continuous(last + 100 * 16)).toBe(true);
  });

  it("does not count a stall (hidden tab) inside a chain, and is false while no frame arrives", () => {
    const c = new FrameContinuity(1000, 3000);
    let last = chain(c, 0, 100, 16);
    expect(c.continuous(last + 4000)).toBe(false);
    last += 30_000; // rAF resumed after the tab came back
    c.tick(last, true);
    expect(c.continuous(last + 16)).toBe(false);
  });
});
