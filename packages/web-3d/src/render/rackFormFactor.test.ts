import { describe, expect, it } from "vitest";
import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import {
  RACK_FORM_FACTORS,
  RACK_HEIGHT_CLASSES,
  fallbackFormFactor,
  getRackFormFactor,
  heightClassForTier,
  nearestHeightClass,
  rackHeightWorld,
} from "./rackFormFactor";

describe("rack form factor table (#104)", () => {
  it("has an entry for every spec in RACK_CATALOG (fails when a spec is added without one)", () => {
    const missing = Object.values(RACK_CATALOG)
      .map((spec) => spec.id as string)
      .filter((id) => RACK_FORM_FACTORS[id] === undefined);
    expect(missing).toEqual([]);
  });

  it("has no stale entries for specs that left the catalog", () => {
    const ids = new Set(Object.values(RACK_CATALOG).map((s) => s.id as string));
    expect(Object.keys(RACK_FORM_FACTORS).filter((id) => !ids.has(id))).toEqual([]);
  });

  it("only uses supported height classes and heights grow monotonically with tier per kind", () => {
    for (const spec of Object.values(RACK_CATALOG)) {
      const ff = getRackFormFactor({ specId: spec.id });
      expect(RACK_HEIGHT_CLASSES).toContain(ff.heightU);
    }
    for (const kind of ["compute", "memory", "storage", "gpu"] as const) {
      const heights = Object.values(RACK_CATALOG)
        .filter((s) => s.kind === kind)
        .sort((a, b) => a.tier - b.tier)
        .map((s) => RACK_FORM_FACTORS[s.id as string]!.heightU);
      expect([...heights].sort((a, b) => a - b)).toEqual(heights);
    }
  });

  it("falls back by kind + tier for unknown specs", () => {
    expect(getRackFormFactor({ specId: "X9", kind: "gpu", tier: 3 })).toEqual({ heightU: 48, widthClass: "wide" });
    expect(getRackFormFactor({ specId: "X9", kind: "compute", tier: 0 })).toEqual({ heightU: 12, widthClass: "narrow" });
    expect(fallbackFormFactor(undefined, undefined).heightU).toBe(24);
  });

  it("derives a form factor from the spec id pattern and a safe default", () => {
    expect(getRackFormFactor("G7")).toEqual({ heightU: 48, widthClass: "wide" });
    expect(getRackFormFactor("totally-unknown")).toEqual({ heightU: 42, widthClass: "standard" });
    expect(() => getRackFormFactor("")).not.toThrow();
  });

  it("clamps tiers and snaps heights", () => {
    expect(heightClassForTier(-4)).toBe(12);
    expect(heightClassForTier(99)).toBe(48);
    expect(heightClassForTier(Number.NaN)).toBe(12);
    expect(nearestHeightClass(40)).toBe(42);
    expect(nearestHeightClass(1)).toBe(12);
  });

  it("converts U to world height including the frame", () => {
    expect(rackHeightWorld(42)).toBeCloseTo(42 * 0.0445 + 0.12, 5);
  });
});
