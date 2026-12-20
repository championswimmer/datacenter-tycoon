import { describe, expect, it } from "vitest";
import { computeOverlayScale, OVERLAY_MODES, OVERLAY_RAMP, overlayModeInfo, type OverlayRegion } from "./overlayModes";

const region = (over: Partial<OverlayRegion>): OverlayRegion => ({
  powerCostPerKwh: 0.1,
  staffWage: 4000,
  taxRate: 0.1,
  totalPowerAvailable: 1000,
  powerUsed: 200,
  totalStaffAvailable: 100,
  staffUsed: 10,
  ...over,
});

describe("overlay modes (#126)", () => {
  it("formats values like the 2D RegionTable", () => {
    const r = region({ powerCostPerKwh: 0.0834, staffWage: 4362, taxRate: 0.125 });
    expect(overlayModeInfo("powerCost")!.format(r.powerCostPerKwh)).toBe("$0.083");
    expect(overlayModeInfo("staffWage")!.format(r.staffWage)).toBe("$4,362");
    expect(overlayModeInfo("taxRate")!.format(r.taxRate)).toBe("12.5%");
    expect(overlayModeInfo("taxRate")!.format(0.06)).toBe("6%");
    expect(overlayModeInfo("powerRemaining")!.format(5500)).toBe("5,500 kW");
    expect(overlayModeInfo("staffRemaining")!.value(r)).toBe(90);
    expect(overlayModeInfo("powerRemaining")!.value(r)).toBe(800);
    expect(overlayModeInfo("none")).toBeNull();
  });

  it("scales cost modes with the highest value worst and remaining modes with the lowest value worst", () => {
    const regions = new Map([
      ["cheap", region({ powerCostPerKwh: 0.06, totalPowerAvailable: 9000, powerUsed: 0 })],
      ["mid", region({ powerCostPerKwh: 0.12, totalPowerAvailable: 5000, powerUsed: 0 })],
      ["dear", region({ powerCostPerKwh: 0.18, totalPowerAvailable: 1000, powerUsed: 900 })],
    ]);
    const cost = computeOverlayScale("powerCost", regions)!;
    expect([cost.min, cost.max]).toEqual([0.06, 0.18]);
    expect(cost.entries.get("cheap")).toMatchObject({ badness: 0, step: 0 });
    expect(cost.entries.get("dear")).toMatchObject({ badness: 1, step: OVERLAY_RAMP.length - 1 });
    const left = computeOverlayScale("powerRemaining", regions)!;
    expect(left.entries.get("cheap")!.badness).toBe(0); // most power left = best
    expect(left.entries.get("dear")!.badness).toBe(1);
  });

  it("handles no regions, a single region and an unknown mode", () => {
    expect(computeOverlayScale("powerCost", new Map())).toBeNull();
    expect(computeOverlayScale("none", new Map([["a", region({})]]))).toBeNull();
    expect(computeOverlayScale("taxRate", [["a", region({})]])!.entries.get("a")!.badness).toBe(0.5);
  });

  it("lists five modes with unique ids", () => {
    expect(new Set(OVERLAY_MODES.map((m) => m.id)).size).toBe(5);
  });
});
