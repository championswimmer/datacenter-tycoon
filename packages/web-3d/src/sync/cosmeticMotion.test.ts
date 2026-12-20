import { describe, expect, it } from "vitest";
import { PositionTween, blink, clamp01, lerp, lerpAngle, phase, phaseOffsetForId, pingPong, smoothstep } from "./cosmeticMotion.js";

describe("cosmetic motion helpers", () => {
  it("lerps, clamps and smooths", () => {
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(0.3)).toBe(0.3);
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(smoothstep(0.5)).toBe(0.5);
    expect(smoothstep(0.25)).toBeLessThan(0.25);
  });

  it("takes the shortest arc between angles", () => {
    expect(lerpAngle(0, Math.PI / 2, 0.5)).toBeCloseTo(Math.PI / 4, 10);
    expect(lerpAngle(0.1, Math.PI * 2 - 0.1, 0.5)).toBeCloseTo(0, 10);
    expect(lerpAngle(1, 1, 0.7)).toBeCloseTo(1, 10);
  });

  it("loops phases, ping-pongs and blinks", () => {
    expect(phase(2.5, 2)).toBeCloseTo(0.25, 10);
    expect(phase(0, 2, 0.75)).toBeCloseTo(0.75, 10);
    expect(phase(-0.5, 2)).toBeCloseTo(0.75, 10);
    expect([0, 0.25, 0.5, 0.75].map(pingPong)).toEqual([0, 0.5, 1, 0.5]);
    expect(blink(0.1, 1)).toBe(true);
    expect(blink(0.6, 1)).toBe(false);
    expect(blink(0.6, 1, 0.5, 0.25)).toBe(true); // phase 0.1 is inside the 25 % duty
    expect(blink(0.0, 1, 0.5, 0.25)).toBe(false); // phase 0.5 is outside it
  });

  it("derives stable, well-spread per-entity phase offsets", () => {
    expect(phaseOffsetForId("rack-1")).toBe(phaseOffsetForId("rack-1"));
    const offsets = new Set(Array.from({ length: 200 }, (_, i) => phaseOffsetForId(`rack-${i}`)));
    expect(offsets.size).toBeGreaterThan(190);
    for (const value of offsets) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe("PositionTween", () => {
  it("moves from the previous destination to the new one as the tick fraction advances", () => {
    const tween = new PositionTween([0, 0, 0]);
    expect(tween.sample(0.5)).toEqual([0, 0, 0]);
    tween.retarget([10, 0, 4]);
    expect(tween.sample(0)).toEqual([0, 0, 0]);
    expect(tween.sample(0.5)).toEqual([5, 0, 2]);
    expect(tween.sample(1)).toEqual([10, 0, 4]);
    tween.retarget([10, 6, 4]);
    expect(tween.sample(0)).toEqual([10, 0, 4]);
    expect(tween.sample(1)).toEqual([10, 6, 4]);
  });

  it("is linear by default (continuous velocity across days) and accepts an easing and an output vector", () => {
    const tween = new PositionTween([0, 0, 0]);
    tween.retarget([8, 0, 0]);
    const out: [number, number, number] = [0, 0, 0];
    expect(tween.sample(0.25, out)).toBe(out);
    expect(out[0]).toBe(2);
    expect(tween.sample(0.25, out, smoothstep)[0]).toBeLessThan(2);
    expect(tween.sample(1.5)[0]).toBe(8); // fractions beyond the day clamp
  });
});
