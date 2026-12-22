// @vitest-environment jsdom
/**
 * Closed-loop test of the adaptive quality stack (#153, #90, #155): the real `useQuality` hook (DPR ladder + tier governor +
 * frame continuity) fed by the real drei `PerformanceMonitor`, driven by a virtual clock and a stubbed frame-cost model.
 * Only R3F's `useFrame` is replaced (a manual frame pump), so nothing here needs WebGL.
 */
import { useEffect, type ReactElement } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const frameSubscribers = vi.hoisted(() => new Set<{ callback: () => void }>());
const afterEffects = vi.hoisted(() => new Set<{ callback: () => void }>());
/** Stand-in for R3F's `state.internal.frames`: frames already requested when the frame being simulated ends. */
const r3fState = vi.hoisted(() => ({ frames: 0 }));

vi.mock("@react-three/fiber", async () => {
  const react = await import("react");
  return {
    // Same contract as R3F's: the latest render's callback runs once per frame, in subscription order.
    useFrame: (callback: () => void) => {
      const ref = react.useRef({ callback });
      ref.current.callback = callback;
      react.useEffect(() => {
        const subscriber = ref.current;
        frameSubscribers.add(subscriber);
        return () => void frameSubscribers.delete(subscriber);
      }, []);
    },
    // Same contract as R3F's: after-effects run after every `useFrame` subscriber of the frame.
    addAfterEffect: (callback: () => void) => {
      const subscriber = { callback };
      afterEffects.add(subscriber);
      return () => void afterEffects.delete(subscriber);
    },
    useStore: () => ({ getState: () => ({ frameloop: "demand", internal: r3fState }) }),
  };
});

import { PerformanceMonitor } from "@react-three/drei/core/PerformanceMonitor.js";
import { dprCapFor } from "../engine/dpr.js";
import { LookSettingsStore, setLookSettingsForTests } from "./lookSettings";
import { QUALITY_TIERS, STEP_UP_COOLDOWN_MS, STEP_UP_PROBATION_MS, type DeviceHints, type QualityTier } from "./quality";
import { FrameTicker } from "../scene/FrameTicker";
import { useQuality, type QualityState } from "./useQuality";

const VSYNC_MS = 1000 / 60;

interface Sample {
  tMs: number;
  tier: QualityTier;
  dpr: number;
}

/** Mirrors `SceneCanvas`: the monitor first, then the frame ticker that feeds the continuity guard. */
function Harness({ onQuality }: { onQuality: (quality: QualityState) => void }): ReactElement {
  const quality = useQuality();
  useEffect(() => {
    onQuality(quality);
  });
  return (
    <>
      <PerformanceMonitor onChange={quality.onPerformanceChange} />
      <FrameTicker onFrame={quality.onFrame} />
    </>
  );
}

/** Deterministic noise in [-1, 1] so frame times are not perfectly flat. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

type FrameCost = (tier: QualityTier, dpr: number, tMs: number) => number;

interface Run {
  samples: Sample[];
  /** Times at which the tier changed, with the tier it changed to. */
  tierChanges: Array<{ tMs: number; tier: QualityTier }>;
  /** Pixel ratio changes (the cheap ladder). */
  dprChanges: number;
  final: Sample;
}

function simulate(options: {
  hints: DeviceHints;
  startTier: QualityTier;
  seconds: number;
  cost: FrameCost;
  /** Overrides the frame interval (idle on-demand periods, woken by an event, nothing requested). Return `undefined` to render back to back. */
  gapMs?: (tMs: number) => number | undefined;
  /** Bursts of `frames` back-to-back frames (each requesting the next) followed by `idleMs` of nothing: clicks and short animations. */
  burst?: { frames: number; idleMs: number };
}): Run {
  frameSubscribers.clear();
  afterEffects.clear();
  const store = new LookSettingsStore(undefined, options.hints);
  store.set({ quality: "auto", autoTier: options.startTier });
  setLookSettingsForTests(store);
  const coarse = options.hints.coarsePointer;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("pointer: coarse") ? coarse : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });

  let t = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => t);
  let current: QualityState | undefined;
  render(
    <Harness onQuality={(quality) => (current = quality)} />,
  );
  const rand = noise(7);
  const samples: Sample[] = [];
  const tierChanges: Run["tierChanges"] = [];
  let dprChanges = 0;
  let lastTier = current!.tier;
  let lastDpr = current!.dpr;
  const end = t + options.seconds * 1000;
  const start = t;
  let inBurst = 0;
  while (t < end) {
    const tier = current!.tier;
    const cost = options.cost(tier, current!.dpr, t - start) * (1 + 0.04 * rand());
    let gap = options.gapMs?.(t - start);
    let requestsNext = gap === undefined;
    if (options.burst) {
      // the last frame of a burst requests nothing; the frame that follows it was woken by an event after the idle gap
      const lastOfBurst = inBurst === options.burst.frames - 1;
      requestsNext = !lastOfBurst;
      gap = inBurst === 0 ? options.burst.idleMs : undefined;
      inBurst = lastOfBurst ? 0 : inBurst + 1;
    }
    // A frame takes `cost` ms; the display presents on the next vsync after that.
    t += gap ?? Math.max(VSYNC_MS, Math.ceil(cost / VSYNC_MS - 1e-9) * VSYNC_MS);
    // Continuous rendering requests the next frame from inside this one (`invalidate()` in a frame); an idle gap does not.
    r3fState.frames = requestsNext ? 1 : 0;
    act(() => {
      for (const subscriber of [...frameSubscribers]) subscriber.callback();
      for (const effect of [...afterEffects]) effect.callback();
    });
    const now = current!;
    if (now.tier !== lastTier) {
      tierChanges.push({ tMs: t - start, tier: now.tier });
      lastTier = now.tier;
    }
    if (now.dpr !== lastDpr) {
      dprChanges++;
      lastDpr = now.dpr;
    }
    samples.push({ tMs: t - start, tier: now.tier, dpr: now.dpr });
  }
  return { samples, tierChanges, dprChanges, final: samples[samples.length - 1]! };
}

const PHONE: DeviceHints = { coarsePointer: true, narrowViewport: true };
const DESKTOP: DeviceHints = { coarsePointer: false };

/** Frame cost grows with the tier's work and with the pixel count (dpr²). `base` is the cost of `low` at dpr 1. */
function tierCost(base: Record<QualityTier, number>): FrameCost {
  return (tier, dpr) => base[tier] * dpr * dpr;
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  setLookSettingsForTests(null);
  vi.restoreAllMocks();
});

describe("adaptive quality, closed loop (real useQuality + drei PerformanceMonitor, virtual clock)", () => {
  it("steps a hopelessly slow desktop all the way down, monotonically, then stays put", () => {
    // 45 ms at the floor of every tier: nothing fits, so it must end on `low` at the DPR floor and stop moving.
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 180, cost: () => 45 });
    expect(run.tierChanges.map((c) => c.tier)).toEqual(["medium", "low"]);
    expect(run.final.tier).toBe("low");
    expect(run.final.dpr).toBe(1);
    const lastChange = run.tierChanges[run.tierChanges.length - 1]!.tMs;
    expect(lastChange).toBeLessThan(90_000);
    // nothing after the last step down (the pixel ratio re-descends its ladder from the reset factor within a few windows)
    expect(run.samples.filter((s) => s.tMs > lastChange).every((s) => s.tier === "low")).toBe(true);
    expect(run.samples.filter((s) => s.tMs > lastChange + 30_000).every((s) => s.dpr === 1)).toBe(true);
  });

  it("steps down on the way to a tier that fits, and does not step further than needed", () => {
    // high 30 ms, medium 14 ms, low 8 ms at dpr 1 (dpr scales it): medium fits (60 fps) at its floor, high does not.
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 240, cost: tierCost({ low: 8, medium: 14, high: 30 }) });
    expect(run.final.tier).toBe("medium");
    expect(run.tierChanges[0]).toMatchObject({ tier: "medium" });
    // it may climb back to try high once (probation), but each probe costs one step: bounded.
    expect(run.tierChanges.length).toBeLessThanOrEqual(3);
  });

  it("steps back up when frames are fast, up to the device ceiling and no further (phone: medium)", () => {
    const run = simulate({ hints: PHONE, startTier: "low", seconds: 240, cost: () => 6 });
    expect(run.tierChanges.map((c) => c.tier)).toEqual(["medium"]);
    expect(run.final.tier).toBe("medium");
  });

  it("climbs to high on a fast desktop that started low", () => {
    const run = simulate({ hints: DESKTOP, startTier: "low", seconds: 240, cost: () => 5 });
    expect(run.tierChanges.map((c) => c.tier)).toEqual(["medium", "high"]);
    expect(run.final.tier).toBe("high");
  });

  it("does not oscillate when the next tier up does not fit: one failed probe, then the ceiling holds", () => {
    // low is smooth (8 ms), medium cannot hold 40 fps even at dpr 1 (30 ms): the classic flip-flop case.
    const run = simulate({ hints: PHONE, startTier: "low", seconds: 600, cost: tierCost({ low: 8, medium: 30, high: 60 }) });
    expect(run.tierChanges.map((c) => c.tier)).toEqual(["medium", "low"]);
    expect(run.final.tier).toBe("low");
    // after the reversal the governor stays quiet for the rest of the 10 minutes
    const reversal = run.tierChanges[1]!.tMs;
    expect(reversal).toBeLessThan(STEP_UP_PROBATION_MS);
    expect(run.samples.filter((s) => s.tMs > reversal).every((s) => s.tier === "low")).toBe(true);
  });

  it("is bounded when frames straddle the vsync edge (60/30 fps mix): at most a step down per tier, never back and forth", () => {
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 600, cost: () => 16.8 });
    expect(run.tierChanges.length).toBeLessThanOrEqual(2);
  });

  it("recovers: slow for a minute, then fast again, it steps back up and settles", () => {
    const run = simulate({
      hints: DESKTOP,
      startTier: "high",
      seconds: 420,
      cost: (_tier, _dpr, tMs) => (tMs < 60_000 ? 45 : 6),
    });
    const downs = run.tierChanges.filter((c) => c.tMs < 70_000);
    expect(downs.map((c) => c.tier)).toEqual(["medium", "low"]);
    expect(run.final.tier).toBe("high");
    expect(run.tierChanges.length).toBeLessThanOrEqual(4);
    // settled: the final 60 s has no change
    expect(run.tierChanges[run.tierChanges.length - 1]!.tMs).toBeLessThan(420_000 - 60_000);
  });

  it("ignores idle on-demand periods (sparse frames are not a slow device)", () => {
    // one frame per 600 ms looks like 1.7 fps to the monitor, but nothing is rendering continuously
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 120, cost: () => 6, gapMs: () => 600 });
    expect(run.tierChanges).toEqual([]);
    expect(run.final.tier).toBe("high");
  });
  it("ignores bursts of slow frames between idle periods (short animations on a slow machine are not a verdict)", () => {
    // 8 frames at 200 ms (1.6 s) every 5 s: each burst looks like 5 fps, but none lasts a monitor window
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 300, cost: () => 200, burst: { frames: 8, idleMs: 3400 } });
    expect(run.tierChanges).toEqual([]);
    expect(run.final.tier).toBe("high");
  });

  it("steps a continuously rendering 5 fps device down to the floor and settles (a slow frame gap is not idle)", () => {
    // 200 ms per frame at every tier and pixel ratio: back-to-back frames at 5 fps. Median gap 200 ms is above the old 120 ms "idle" cut.
    const run = simulate({ hints: DESKTOP, startTier: "high", seconds: 240, cost: () => 200 });
    expect(run.tierChanges.map((c) => c.tier)).toEqual(["medium", "low"]);
    expect(run.final.tier).toBe("low");
    expect(run.final.dpr).toBe(1);
    const lastChange = run.tierChanges[run.tierChanges.length - 1]!.tMs;
    expect(run.samples.filter((s) => s.tMs > lastChange).every((s) => s.tier === "low")).toBe(true);
    expect(lastChange).toBeLessThan(180_000);
  });

  it("settles within a bounded number of transitions for any device speed (grid of tier costs, 10 simulated minutes each)", () => {
    const failures: string[] = [];
    for (const hints of [PHONE, DESKTOP]) {
      for (const startTier of ["low", "medium", "high"] as const) {
        if (hints.coarsePointer && startTier === "high") continue; // phones never persist `high`
        for (const low of [4, 8, 12, 16, 24, 32, 48]) {
          for (const growth of [1, 1.5, 2.5]) {
            const base = { low, medium: low * growth, high: low * growth * growth };
            const run = simulate({ hints, startTier, seconds: 600, cost: tierCost(base) });
            const label = `${hints.coarsePointer ? "phone" : "desktop"} from ${startTier}, base ${JSON.stringify(base)}`;
            const changes = run.tierChanges.map((c) => `${c.tier}@${Math.round(c.tMs / 1000)}s`).join(" ");
            // Each tier boundary is crossed at most twice (down, one probe back up) and a failed probe lowers the ceiling.
            if (run.tierChanges.length > 4) failures.push(`${label}: ${run.tierChanges.length} transitions: ${changes}`);
            // Settled: no change in the last 60% of the run.
            const last = run.tierChanges[run.tierChanges.length - 1]?.tMs ?? 0;
            if (last > 240_000) failures.push(`${label}: still moving at ${Math.round(last / 1000)}s: ${changes}`);
            // Hysteresis: never back up to a tier within the cooldown after leaving it.
            let previous: { tMs: number; tier: QualityTier } | undefined;
            let from: QualityTier = startTier;
            for (const change of run.tierChanges) {
              const wentUp = QUALITY_TIERS.indexOf(change.tier) > QUALITY_TIERS.indexOf(from);
              if (wentUp && previous && change.tMs - previous.tMs < STEP_UP_COOLDOWN_MS) failures.push(`${label}: stepped up ${change.tMs - previous.tMs} ms after a step down`);
              previous = QUALITY_TIERS.indexOf(change.tier) < QUALITY_TIERS.indexOf(from) ? change : previous;
              from = change.tier;
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    // 100+ simulated 10-minute runs: ~3 s locally, over the 5 s default under CI coverage instrumentation.
  }, 120_000);
});
