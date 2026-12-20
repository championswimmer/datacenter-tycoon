/**
 * Shared palette atlas (#105). One tiny `DataTexture` generated in code (no image file): a 16×16 grid of flat colour
 * cells, each a named swatch sampled from the cover art. Geometries map every vertex UV to the centre of a swatch cell
 * so the whole game shares ONE material and batches.
 */
import {
  DataTexture,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Color,
  type BufferGeometry,
  BufferAttribute,
} from "three";

// The swatch data lives in `paletteData.ts` (three-free, see there); re-exported so existing imports keep working.
import { PALETTE, PALETTE_GRID, PALETTE_SIZE, SWATCH_NAMES, swatchIndex, swatchUv, type SwatchName } from "./paletteData";
export { PALETTE, PALETTE_GRID, PALETTE_SIZE, SWATCH_NAMES, swatchIndex, swatchUv };
export type { SwatchName };

/** `THREE.Color` (linear working space) of a swatch, for places that need a colour value (instanceColor, uniforms). */
export function swatchColor(name: SwatchName, target: Color = new Color()): Color {
  return target.set(PALETTE[name]);
}

/** Pack the palette into RGBA bytes (sRGB). Exposed for tests and the future KTX2/PNG bake. */
export function buildPaletteBytes(): Uint8Array {
  const data = new Uint8Array(PALETTE_SIZE * 4);
  const tmp = new Color();
  for (let i = 0; i < PALETTE_SIZE; i += 1) {
    const name = SWATCH_NAMES[i];
    // Unused cells are white so a bad UV is obvious but harmless.
    const hex = name ? PALETTE[name] : "#ffffff";
    tmp.set(hex);
    // `Color.set` converts sRGB hex → linear; read back as sRGB bytes since the texture is flagged sRGB.
    const srgb = tmp.getHex(SRGBColorSpace);
    data[i * 4] = (srgb >> 16) & 255;
    data[i * 4 + 1] = (srgb >> 8) & 255;
    data[i * 4 + 2] = srgb & 255;
    data[i * 4 + 3] = 255;
  }
  return data;
}

/** Create the palette `DataTexture` (16×16, nearest filtering, no mipmaps, sRGB). */
export function createPaletteTexture(): DataTexture {
  const tex = new DataTexture(buildPaletteBytes(), PALETTE_GRID, PALETTE_GRID, RGBAFormat, UnsignedByteType);
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  tex.name = "palette-atlas";
  return tex;
}

/** Write a constant UV (swatch cell centre) into every vertex of `geometry`. Returns the same geometry. */
export function paintGeometry<T extends BufferGeometry>(geometry: T, swatch: SwatchName): T {
  const count = geometry.getAttribute("position").count;
  const [u, v] = swatchUv(swatch);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  return geometry;
}
