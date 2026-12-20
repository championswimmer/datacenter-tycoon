import { afterEach, describe, expect, it } from "vitest";
import { rackUniforms } from "../render/rack";
import { getMaterials, NIGHT_GLOW_SWATCHES, createNightGlowTexture } from "../render/materials";
import { PALETTE_GRID, SWATCH_NAMES } from "../render/palette";
import { nightGlow, setNightGlow } from "./glow";
import { EMISSIVE_NIGHT_BOOST, LED_INTENSITY_DAY, LED_INTENSITY_NIGHT_BOOST, WINDOW_GLOW_NIGHT, applyNightGlow } from "./nightGlow";

afterEach(() => void applyNightGlow(0));

describe("night glow (#152)", () => {
  it("clamps and reports changes", () => {
    expect(setNightGlow(2)).toBe(true);
    expect(nightGlow.value).toBe(1);
    expect(setNightGlow(1)).toBe(false);
    expect(setNightGlow(Number.NaN)).toBe(true);
    expect(nightGlow.value).toBe(0);
  });

  it("lights up the windows, LED strips and rack LEDs at night and restores daylight values", () => {
    const m = getMaterials();
    applyNightGlow(0);
    expect(m.palette.emissiveIntensity).toBe(0);
    expect(rackUniforms.uLedIntensity.value).toBe(LED_INTENSITY_DAY);
    expect(m.emissive.color.r).toBe(1);

    applyNightGlow(1);
    expect(m.palette.emissiveIntensity).toBe(WINDOW_GLOW_NIGHT);
    expect(m.paletteDoubleSided.emissiveIntensity).toBe(WINDOW_GLOW_NIGHT);
    expect(rackUniforms.uLedIntensity.value).toBe(LED_INTENSITY_DAY + LED_INTENSITY_NIGHT_BOOST);
    expect(m.emissive.color.r).toBe(1 + EMISSIVE_NIGHT_BOOST);
    expect(nightGlow.value).toBe(1);

    applyNightGlow(0.5);
    expect(m.palette.emissiveIntensity).toBeCloseTo(WINDOW_GLOW_NIGHT / 2, 9);
  });

  it("the palette emissive map only lights the window swatches", () => {
    const texture = createNightGlowTexture();
    const data = texture.image.data as Uint8Array;
    const glowing = new Set(Object.keys(NIGHT_GLOW_SWATCHES));
    SWATCH_NAMES.forEach((name, i) => {
      const lit = (data[i * 4] as number) + (data[i * 4 + 1] as number) + (data[i * 4 + 2] as number) > 0;
      expect(lit).toBe(glowing.has(name));
    });
    expect(texture.image.width).toBe(PALETTE_GRID);
    expect(getMaterials().palette.emissiveMap).toBe(getMaterials().nightGlowTexture);
  });
});
