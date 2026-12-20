/**
 * Colour-grading LUT (#150), generated in code (no image asset). Applied after tone mapping, in display (sRGB) space, to
 * give the flat palette the saturated, sunny, slightly contrasty cover-art feel that a neutral tone mapper mutes:
 *
 * - a gentle S-curve for contrast,
 * - a saturation lift (more on mid-tones than on near-white / near-black so skin, concrete and LEDs do not go neon),
 * - split toning: warm highlights, cool shadows (matches the warm sun / blue hemisphere light).
 *
 * `gradeColour` is the pure per-colour function (tested); `createGradeLut` bakes it into a `LookupTexture`.
 */
import { LookupTexture } from "postprocessing";
import { LinearFilter } from "three";

export interface GradeOptions {
  contrast: number;
  saturation: number;
  /** Added to the shadows (rgb, 0..1) weighted by `1 − luma`. */
  shadowTint: readonly [number, number, number];
  /** Added to the highlights weighted by `luma`. */
  highlightTint: readonly [number, number, number];
  /** Gamma applied to luma (<1 brightens mid-tones). */
  gamma: number;
}

export const DEFAULT_GRADE: GradeOptions = {
  contrast: 0.08,
  saturation: 0.04,
  shadowTint: [-0.004, 0.002, 0.028],
  highlightTint: [0.016, 0.008, -0.01],
  gamma: 1,
};

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const smooth = (x: number): number => x * x * (3 - 2 * x);

/** Grades one sRGB colour (components 0..1). Identity when `options` is neutral. */
export function gradeColour(
  rgb: readonly [number, number, number],
  options: GradeOptions = DEFAULT_GRADE,
): [number, number, number] {
  let [r, g, b] = rgb;
  // Saturation around luma, tapering at both ends of the tonal range.
  const l = luma(r, g, b);
  const taper = 1 - Math.abs(l * 2 - 1) ** 3;
  const sat = 1 + options.saturation * taper;
  r = l + (r - l) * sat;
  g = l + (g - l) * sat;
  b = l + (b - l) * sat;
  // Contrast: blend toward a smoothstep S-curve.
  const curve = (x: number): number => {
    const c = clamp01(x);
    return c + (smooth(c) - c) * options.contrast * 2;
  };
  r = curve(r);
  g = curve(g);
  b = curve(b);
  // Gamma on each channel (mid-tone lift).
  const inv = options.gamma;
  r = r ** inv;
  g = g ** inv;
  b = b ** inv;
  // Split tone.
  const l2 = luma(r, g, b);
  const sh = 1 - l2;
  r += options.shadowTint[0] * sh * sh + options.highlightTint[0] * l2 * l2;
  g += options.shadowTint[1] * sh * sh + options.highlightTint[1] * l2 * l2;
  b += options.shadowTint[2] * sh * sh + options.highlightTint[2] * l2 * l2;
  return [clamp01(r), clamp01(g), clamp01(b)];
}

export const LUT_SIZE = 32;

/** Bakes {@link gradeColour} into a 3D LUT of `size`³ entries. */
export function createGradeLut(size = LUT_SIZE, options: GradeOptions = DEFAULT_GRADE): LookupTexture {
  const lut = LookupTexture.createNeutral(size);
  const data = lut.image.data as unknown as Float32Array;
  const step = 1 / (size - 1);
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const i = (r + g * size + b * size * size) * 4;
        const [gr, gg, gb] = gradeColour([r * step, g * step, b * step], options);
        data[i] = gr;
        data[i + 1] = gg;
        data[i + 2] = gb;
      }
    }
  }
  lut.name = "look-grade";
  lut.minFilter = LinearFilter;
  lut.magFilter = LinearFilter;
  lut.needsUpdate = true;
  return lut;
}

let cached: LookupTexture | null = null;

/** The shared LUT (built once; ~33k entries). */
export function getGradeLut(): LookupTexture {
  cached ??= createGradeLut();
  return cached;
}

export function disposeGradeLut(): void {
  cached?.dispose();
  cached = null;
}
