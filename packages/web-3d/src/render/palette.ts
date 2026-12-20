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

/** sRGB hex swatches. Order is stable: the index is the atlas cell. Append only. */
export const PALETTE = {
  // grass & foliage
  grassLight: "#8fdc55",
  grass: "#63bf3f",
  grassDark: "#3f9d36",
  leaf: "#34a046",
  leafDark: "#237a3c",
  pine: "#1d7050",
  pineLight: "#2f9060",
  // sun & sky
  sun: "#ffd75e",
  sunWarm: "#ffb347",
  orange: "#f58a1f",
  orangeDark: "#d9650f",
  skyLight: "#c6ebff",
  sky: "#62bcf7",
  skyDeep: "#2f8fe3",
  cloud: "#ffffff",
  // ground & roads
  asphalt: "#4b505c",
  asphaltLight: "#626875",
  roadMarking: "#f6f2e2",
  roadMarkingYellow: "#ffd23a",
  sidewalk: "#d6d2c9",
  dirt: "#c9985c",
  dirtDark: "#a87a45",
  water: "#4fb4e8",
  // concrete & metal
  concrete: "#c9ccd1",
  concreteLight: "#e6e8eb",
  concreteDark: "#9aa1aa",
  metal: "#8d96a3",
  metalDark: "#5c6471",
  metalLight: "#b9c1cc",
  copper: "#c9763a",
  white: "#f7f7f5",
  black: "#1a1c22",
  // wood
  wood: "#a9713d",
  woodDark: "#7b4b27",
  woodLight: "#cc9863",
  // racks
  rackBody: "#414860",
  rackFrame: "#2b3040",
  rackDoor: "#454e64",
  rackPanel: "#58637d",
  rackPanelLight: "#6d7a99",
  // LED / status colours (per rack kind) and warnings
  ledCompute: "#3ec8ff",
  ledMemory: "#c06bff",
  ledStorage: "#4ee08a",
  ledGpu: "#ffb13c",
  warning: "#ffbf1f",
  repair: "#ff5436",
  ok: "#36c96f",
  // glass & solar
  glass: "#a6dcf0",
  glassDark: "#6fb2d6",
  solarCell: "#2a5db2",
  solarCellLight: "#4a82d4",
  solarFrame: "#cfd6df",
  // buildings
  brick: "#b9573f",
  roofRed: "#c9503c",
  roofGrey: "#6b7280",
  plasterWhite: "#f1ece0",
  plasterYellow: "#f2d38a",
  plasterBlue: "#9cc4e8",
  plasterPink: "#eab0b0",
  plasterGreen: "#b5dba5",
  // vehicles & people
  carRed: "#e0483a",
  carBlue: "#3d79d8",
  carYellow: "#f4b82a",
  carWhite: "#eef0f2",
  carGreen: "#3fa563",
  skin: "#f2c28b",
  skinDark: "#b97b50",
  hardHat: "#ffc61a",
  shirt: "#3b6fd1",
  overalls: "#35507f",
  vest: "#ff8c1a",
  hair: "#4a3322",
  // trunks & misc
  trunk: "#6b4a2b",
  sign: "#ef8a22",
  signText: "#fffdf5",
  steam: "#f3f6f8",
} as const;

export type SwatchName = keyof typeof PALETTE;

export const SWATCH_NAMES = Object.keys(PALETTE) as SwatchName[];

export const PALETTE_GRID = 16;
export const PALETTE_SIZE = PALETTE_GRID * PALETTE_GRID;

const SWATCH_INDEX: Readonly<Record<string, number>> = Object.fromEntries(SWATCH_NAMES.map((n, i) => [n, i]));

/** Atlas cell index of a swatch. Throws for names outside the palette (typos should fail loudly in tests). */
export function swatchIndex(name: SwatchName): number {
  const idx = SWATCH_INDEX[name];
  if (idx === undefined) throw new Error(`Unknown palette swatch: ${String(name)}`);
  return idx;
}

/** UV of the centre of a swatch cell. */
export function swatchUv(name: SwatchName): readonly [number, number] {
  const idx = swatchIndex(name);
  const col = idx % PALETTE_GRID;
  const row = Math.floor(idx / PALETTE_GRID);
  return [(col + 0.5) / PALETTE_GRID, (row + 0.5) / PALETTE_GRID];
}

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
