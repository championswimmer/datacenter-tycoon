import { describe, expect, it } from "vitest";
import { MAX_RADIUS, MIN_RADIUS, RADIUS_STEP, fitSunFrustum, footprintRadius, quantizeRadius } from "./sunFit";

const DIR: [number, number, number] = [-0.3, 0.8, 0.52];

function lightSpace(dir: readonly number[]) {
  const n = Math.hypot(dir[0] as number, dir[1] as number, dir[2] as number);
  const d = dir.map((v) => v / n) as [number, number, number];
  const cx = [d[2], 0, -d[0]];
  const cl = Math.hypot(cx[0] as number, cx[1] as number, cx[2] as number);
  const x = cx.map((v) => (v as number) / cl) as [number, number, number];
  const y: [number, number, number] = [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]];
  return { x, y, d };
}
const dot = (a: readonly number[], b: readonly number[]) => (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);

describe("radius quantisation", () => {
  it("clamps into [MIN, MAX] and only returns values on the geometric ladder", () => {
    expect(quantizeRadius(1)).toBe(MIN_RADIUS);
    expect(quantizeRadius(10_000)).toBe(MAX_RADIUS);
    for (const r of [13, 20, 33, 71, 150]) {
      const q = quantizeRadius(r);
      expect(q).toBeGreaterThanOrEqual(r);
      expect(q).toBeLessThanOrEqual(r * RADIUS_STEP + 1e-9);
      const steps = Math.log(q / MIN_RADIUS) / Math.log(RADIUS_STEP);
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
    }
  });

  it("is monotonic, so zooming out never shrinks the shadow frustum", () => {
    let previous = 0;
    for (let r = 5; r < 300; r += 3) {
      const q = quantizeRadius(r);
      expect(q).toBeGreaterThanOrEqual(previous);
      previous = q;
    }
  });
});

describe("fitSunFrustum", () => {
  const base = { radius: 40, direction: DIR, mapSize: 2048, casterHeight: 48 };

  it("covers the visible area with a square orthographic frustum looking down the light direction", () => {
    const fit = fitSunFrustum({ ...base, focus: [10, 0, -5] });
    expect(fit.right).toBeGreaterThanOrEqual(40);
    expect(fit.left).toBe(-fit.right);
    expect(fit.top).toBe(fit.right);
    expect(fit.bottom).toBe(-fit.top);
    expect(fit.near).toBeGreaterThan(0);
    expect(fit.far).toBeGreaterThan(fit.near);
    const { d } = lightSpace(DIR);
    const toLight = [fit.position[0] - fit.target[0], fit.position[1] - fit.target[1], fit.position[2] - fit.target[2]];
    const len = Math.hypot(...toLight);
    expect(dot(toLight, d) / len).toBeCloseTo(1, 6);
  });

  it("covers tall casters: the light sits above the highest point that could shade the view", () => {
    const fit = fitSunFrustum({ ...base, focus: [0, 0, 0] });
    expect(fit.position[1]).toBeGreaterThan(48 * 0.8 * 0.9);
    // Depth range reaches the ground behind the focus and the tallest caster in front.
    expect(fit.far).toBeGreaterThan(fit.position[1] / 0.8);
  });

  it("snaps the focus to shadow-map texels in light space (no shimmer when the camera pans)", () => {
    const { x, y } = lightSpace(DIR);
    for (const focus of [[3.1234, 0, 7.77], [-12.5, 0, 0.01], [101.9, 0, -33.3]] as const) {
      const fit = fitSunFrustum({ ...base, focus });
      const texel = (2 * quantizeRadius(base.radius)) / base.mapSize;
      const tx = dot(fit.target, x) / texel;
      const ty = dot(fit.target, y) / texel;
      expect(Math.abs(tx - Math.round(tx))).toBeLessThan(1e-6);
      expect(Math.abs(ty - Math.round(ty))).toBeLessThan(1e-6);
      // And it never moves the focus by more than half a texel.
      const moved = Math.hypot(...fit.target.map((v, i) => v - (focus[i] as number)));
      expect(moved).toBeLessThanOrEqual(texel * Math.SQRT1_2 + 1e-9);
    }
  });

  it("keeps the same snapped target for sub-texel camera moves", () => {
    const a0: [number, number, number] = [20, 0, 20];
    const a = fitSunFrustum({ ...base, focus: a0 });
    const texel = (2 * quantizeRadius(base.radius)) / base.mapSize;
    const b = fitSunFrustum({ ...base, focus: [a.target[0] + texel * 0.05, 0, a.target[2]] });
    const { x, y } = lightSpace(DIR);
    expect(dot(b.target, x)).toBeCloseTo(dot(a.target, x), 6);
    expect(dot(b.target, y)).toBeCloseTo(dot(a.target, y), 6);
  });

  it("handles a straight-down sun", () => {
    const fit = fitSunFrustum({ ...base, direction: [0, 1, 0], focus: [0, 0, 0] });
    expect(Number.isFinite(fit.position[0] + fit.position[1] + fit.position[2])).toBe(true);
    expect(fit.far).toBeGreaterThan(fit.near);
  });

  it("a bigger shadow map gives smaller texels at the same radius", () => {
    expect(fitSunFrustum({ ...base, mapSize: 4096, focus: [0, 0, 0] }).texel).toBeLessThan(
      fitSunFrustum({ ...base, mapSize: 1024, focus: [0, 0, 0] }).texel,
    );
  });
});

describe("footprintRadius", () => {
  it("grows with the view size and shrinks with a steeper pitch for the same height", () => {
    const flat = footprintRadius({ halfHeight: 20, aspect: 1.6, pitch: Math.PI / 6 });
    const steep = footprintRadius({ halfHeight: 20, aspect: 1.6, pitch: Math.PI / 2.2 });
    expect(flat).toBeGreaterThan(steep);
    expect(footprintRadius({ halfHeight: 40, aspect: 1.6, pitch: Math.PI / 4 })).toBeGreaterThan(
      footprintRadius({ halfHeight: 20, aspect: 1.6, pitch: Math.PI / 4 }),
    );
  });
});
