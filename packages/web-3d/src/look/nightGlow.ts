/**
 * Applies the night-glow level (#152) to everything that glows: the palette's window emissive map, the unlit emissive
 * material (LED strips, signs, conduits), rack LEDs and (through `nightGlow`) the fake-glass windows. Uniform and
 * material-parameter writes only — no recompiles, no per-object work.
 */
import { rackUniforms } from "../render/rack";
import { getMaterials } from "../render/materials";
import { setNightGlow } from "./glow";

/** Rack LED strength in daylight and the extra added at full night (bloom makes the difference read as "lights on"). */
export const LED_INTENSITY_DAY = 3.2;
export const LED_INTENSITY_NIGHT_BOOST = 2.4;
/** Window emissive strength of the palette materials at full night. */
export const WINDOW_GLOW_NIGHT = 1.15;
/** The unlit emissive material is multiplied up a little at night (it is tone-mapping exempt and blooms). */
export const EMISSIVE_NIGHT_BOOST = 0.8;

/** Returns true when the level changed (the caller should request a frame). */
export function applyNightGlow(level: number): boolean {
  const changed = setNightGlow(level);
  const n = Math.min(1, Math.max(0, level));
  const materials = getMaterials();
  materials.palette.emissiveIntensity = n * WINDOW_GLOW_NIGHT;
  materials.paletteDoubleSided.emissiveIntensity = n * WINDOW_GLOW_NIGHT;
  materials.emissive.color.setScalar(1 + n * EMISSIVE_NIGHT_BOOST);
  rackUniforms.uLedIntensity.value = LED_INTENSITY_DAY + n * LED_INTENSITY_NIGHT_BOOST;
  return changed;
}
