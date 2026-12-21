import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../../model/renderModel";
import { createTestGame } from "../../testing/gameStates";
import { OVERLAY_MODES, type OverlayRegion } from "./overlayModes";
import { badnessColor, barLength, computeRegionMetricBars, METRIC_GLYPHS, MIN_BAR_LENGTH } from "./regionMetricBars";

const region = (over: Partial<OverlayRegion> = {}): OverlayRegion => ({
  powerCostPerKwh: 0.1,
  staffWage: 5000,
  taxRate: 0.2,
  totalPowerAvailable: 1000,
  powerUsed: 0,
  totalStaffAvailable: 100,
  staffUsed: 0,
  ...over,
});

const pick = (bars: Map<string, ReturnType<typeof computeRegionMetricBars> extends Map<string, infer B> ? B : never>, id: string, metric: string) =>
  bars.get(id)!.find((b) => b.id === metric)!;

const rgb = (color: string): number[] => (/rgb\((\d+), (\d+), (\d+)\)/.exec(color) ?? []).slice(1).map(Number);

describe("region metric bars (#178)", () => {
  const regions: [string, OverlayRegion][] = [
    ["cheap", region({ powerCostPerKwh: 0.05, staffWage: 3000, taxRate: 0.1, powerUsed: 900, staffUsed: 90 })],
    ["mid", region({ powerCostPerKwh: 0.1, staffWage: 6000, taxRate: 0.2, powerUsed: 500, staffUsed: 50 })],
    ["dear", region({ powerCostPerKwh: 0.2, staffWage: 9000, taxRate: 0.3, powerUsed: 0, staffUsed: 0 })],
  ];
  const bars = computeRegionMetricBars(regions);

  it("returns one bar per overlay metric, in overlay order, with the overlay's own format", () => {
    expect(bars.get("mid")!.map((b) => b.id)).toEqual(OVERLAY_MODES.map((m) => m.id));
    const power = pick(bars, "mid", "powerCost");
    expect(power.formatted).toBe(OVERLAY_MODES[0]!.format(0.1));
    expect(power.value).toBe(0.1);
    expect(power.short).toBe(METRIC_GLYPHS.powerCost);
    expect(power.title).toBe(`Power cost / kWh: ${power.formatted}`);
  });

  it("costs: the highest value is the longest and the reddest", () => {
    for (const metric of ["powerCost", "staffWage", "taxRate"]) {
      const lo = pick(bars, "cheap", metric);
      const hi = pick(bars, "dear", metric);
      expect(hi.length).toBe(1);
      expect(lo.length).toBe(MIN_BAR_LENGTH);
      expect(hi.badness).toBe(1);
      expect(lo.badness).toBe(0);
      expect(rgb(hi.color)[0]).toBeGreaterThan(rgb(lo.color)[0]!);
      expect(rgb(hi.color)[1]).toBeLessThan(rgb(lo.color)[1]!);
    }
  });

  it("remaining: the highest value is the longest and the greenest", () => {
    for (const metric of ["powerRemaining", "staffRemaining"]) {
      const lo = pick(bars, "cheap", metric); // 100 kW / 10 staff left
      const hi = pick(bars, "dear", metric); // everything left
      expect(hi.length).toBe(1);
      expect(lo.length).toBe(MIN_BAR_LENGTH);
      expect(hi.badness).toBe(0);
      expect(lo.badness).toBe(1);
      expect(hi.color).toBe(badnessColor(0));
      expect(lo.color).toBe(badnessColor(1));
    }
  });

  it("uses the middle when every region has the same value, and for a single region", () => {
    const same = computeRegionMetricBars([["a", region()], ["b", region()]]);
    for (const bar of same.get("a")!) {
      expect(bar.length).toBeCloseTo(barLength(0.5), 10);
      expect(bar.badness).toBe(0.5);
    }
    const single = computeRegionMetricBars([["only", region()]]);
    expect(single.get("only")!.every((b) => b.length === barLength(0.5))).toBe(true);
    expect(computeRegionMetricBars([]).size).toBe(0);
  });

  it("never draws a bar shorter than the minimum, nor longer than the full width", () => {
    for (const list of bars.values()) {
      for (const bar of list) {
        expect(bar.length).toBeGreaterThanOrEqual(MIN_BAR_LENGTH);
        expect(bar.length).toBeLessThanOrEqual(1);
      }
    }
    expect(barLength(-5)).toBe(MIN_BAR_LENGTH);
    expect(barLength(7)).toBe(1);
  });

  it("colours run green → amber → red continuously and clamp", () => {
    expect(badnessColor(0)).toBe("rgb(58, 178, 84)");
    expect(badnessColor(0.5)).toBe("rgb(244, 190, 38)");
    expect(badnessColor(1)).toBe("rgb(226, 62, 52)");
    expect(badnessColor(-1)).toBe(badnessColor(0));
    expect(badnessColor(9)).toBe(badnessColor(1));
    expect(badnessColor(Number.NaN)).toBe(badnessColor(0.5));
    let last = -Infinity;
    for (let i = 0; i <= 10; i++) {
      const [r, g] = rgb(badnessColor(i / 10));
      expect(r! - g!).toBeGreaterThan(last); // "redness" rises strictly going from good to bad
      last = r! - g!;
    }
  });

  it("is deterministic, whatever the input order of the regions", () => {
    expect(computeRegionMetricBars(regions)).toEqual(computeRegionMetricBars(regions));
    const reversed = computeRegionMetricBars([...regions].reverse());
    expect(reversed.get("mid")).toEqual(bars.get("mid"));
  });

  it("works on the RenderModel regions", () => {
    const model = projectRenderModel(createTestGame());
    const all = computeRegionMetricBars([...model.regions.values()].map((r) => [r.id as string, r] as const));
    expect(all.size).toBe(model.regions.size);
    for (const list of all.values()) expect(list).toHaveLength(5);
  });
});
