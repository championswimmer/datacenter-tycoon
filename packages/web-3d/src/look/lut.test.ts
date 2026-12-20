import { describe, expect, it } from "vitest";
import { DEFAULT_GRADE, LUT_SIZE, createGradeLut, gradeColour, type GradeOptions } from "./lut";

const NEUTRAL: GradeOptions = { contrast: 0, saturation: 0, shadowTint: [0, 0, 0], highlightTint: [0, 0, 0], gamma: 1 };
const luma = (c: readonly number[]) => 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
const sat = (c: readonly number[]) => Math.max(...c) - Math.min(...c);

describe("gradeColour", () => {
  it("is the identity with neutral options", () => {
    for (const c of [[0, 0, 0], [1, 1, 1], [0.2, 0.5, 0.8], [0.9, 0.1, 0.4]] as const) {
      const out = gradeColour(c, NEUTRAL);
      c.forEach((v, i) => expect(out[i]).toBeCloseTo(v, 9));
    }
  });

  it("boosts mid-tone saturation but leaves greys grey-ish and never leaves 0..1", () => {
    const green = [0.39, 0.75, 0.25] as const;
    expect(sat(gradeColour(green))).toBeGreaterThan(sat(green));
    const grey = gradeColour([0.5, 0.5, 0.5]);
    expect(sat(grey)).toBeLessThan(0.05);
    for (const c of [[1, 0, 0], [0, 1, 1], [0.01, 0.99, 0.5], [1, 1, 1], [0, 0, 0]] as const) {
      for (const v of gradeColour(c)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("keeps white and black essentially where they were (the LUT must not clip or crush the palette)", () => {
    const white = gradeColour([1, 1, 1]);
    const black = gradeColour([0, 0, 0]);
    expect(luma(white)).toBeGreaterThan(0.97);
    expect(luma(black)).toBeLessThan(0.05);
  });

  it("is monotonic in luma along the grey axis (contrast without banding or inversions)", () => {
    let previous = -1;
    for (let v = 0; v <= 1.0001; v += 0.02) {
      const l = luma(gradeColour([v, v, v]));
      expect(l).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = l;
    }
  });

  it("tints shadows cool and highlights warm", () => {
    const shadow = gradeColour([0.1, 0.1, 0.1]);
    const highlight = gradeColour([0.9, 0.9, 0.9]);
    expect(shadow[2]).toBeGreaterThan(shadow[0]);
    expect(highlight[0]).toBeGreaterThan(highlight[2]);
  });

  it("uses a modest default grade (the look comes from lighting, the LUT only finishes it)", () => {
    expect(DEFAULT_GRADE.saturation).toBeLessThan(0.25);
    expect(DEFAULT_GRADE.contrast).toBeLessThan(0.2);
  });
});

describe("createGradeLut", () => {
  it("bakes size³ RGBA entries whose corners match the grade function", () => {
    const lut = createGradeLut(8, DEFAULT_GRADE);
    const data = lut.image.data as unknown as Float32Array;
    expect(data.length).toBe(8 * 8 * 8 * 4);
    const at = (r: number, g: number, b: number) => {
      const i = (r + g * 8 + b * 64) * 4;
      return [data[i], data[i + 1], data[i + 2]] as number[];
    };
    const mid = gradeColour([3 / 7, 5 / 7, 1 / 7]);
    at(3, 5, 1).forEach((v, i) => expect(v).toBeCloseTo(mid[i] as number, 6));
    expect(at(7, 7, 7).every((v) => v > 0.97)).toBe(true);
    expect(data[3]).toBe(1);
    expect(LUT_SIZE).toBeLessThanOrEqual(33);
  });

  it("an identity LUT is neutral", () => {
    const lut = createGradeLut(4, NEUTRAL);
    const data = lut.image.data as unknown as Float32Array;
    expect(data[(1 + 2 * 4 + 3 * 16) * 4]).toBeCloseTo(1 / 3, 6);
    expect(data[(1 + 2 * 4 + 3 * 16) * 4 + 1]).toBeCloseTo(2 / 3, 6);
    expect(data[(1 + 2 * 4 + 3 * 16) * 4 + 2]).toBeCloseTo(1, 6);
  });
});
