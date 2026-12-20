/** Filler city buildings (#119): houses, shops, offices and industrial sheds. Palette-coloured, one merged geometry each. */
import type { BufferGeometry } from "three";
import { box, cylinder, gableRoof, mergeParts } from "./geo";
import type { SwatchName } from "./palette";

export type CityBuildingKind = "house" | "shop" | "office" | "industrial";
export const CITY_BUILDING_KINDS: readonly CityBuildingKind[] = ["house", "shop", "office", "industrial"];

const PLASTER: readonly SwatchName[] = ["plasterWhite", "plasterYellow", "plasterBlue", "plasterPink", "plasterGreen"];
const ROOFS: readonly SwatchName[] = ["roofRed", "roofGrey", "orangeDark"];

export interface CityBuildingOptions {
  /** Colour/shape variation index (wraps). */
  variant?: number;
  /** Footprint width (X) and depth (Z). Defaults per kind. */
  width?: number;
  depth?: number;
}

/** Window quads as thin boxes on the +Z face, `rows × cols`. */
function windows(parts: BufferGeometry[], w: number, d: number, rows: number, cols: number, y0: number, pitchY: number, swatch: SwatchName = "skyDeep"): void {
  const pitch = w / cols;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      parts.push(box(pitch * 0.5, pitchY * 0.5, 0.06, swatch, { x: -w / 2 + pitch * (c + 0.5), y: y0 + r * pitchY, z: d / 2 }));
      parts.push(box(pitch * 0.5, pitchY * 0.5, 0.06, swatch, { x: -w / 2 + pitch * (c + 0.5), y: y0 + r * pitchY, z: -d / 2 }));
    }
  }
}

/** Build a filler building. Base at y = 0, centred on the origin, front facing +Z. */
export function buildCityBuilding(kind: CityBuildingKind, opts: CityBuildingOptions = {}): BufferGeometry {
  const v = Math.abs(Math.trunc(opts.variant ?? 0));
  const plaster = PLASTER[v % PLASTER.length]!;
  const roof = ROOFS[v % ROOFS.length]!;
  const parts: BufferGeometry[] = [];
  switch (kind) {
    case "house": {
      const w = opts.width ?? 5;
      const d = opts.depth ?? 6;
      parts.push(box(w, 2.8, d, plaster));
      parts.push(gableRoof(d + 0.6, w + 0.6, 1.8, roof, { y: 2.8, ry: Math.PI / 2 }));
      parts.push(box(0.9, 1.7, 0.08, "woodDark", { x: -w / 4, z: d / 2 }));
      windows(parts, w, d, 1, 2, 1.1, 1.2);
      parts.push(box(0.6, 1.6, 0.6, "brick", { x: w / 4, y: 2.8, z: -d / 4 }));
      return mergeParts(parts);
    }
    case "shop": {
      const w = opts.width ?? 7;
      const d = opts.depth ?? 6;
      parts.push(box(w, 3.6, d, plaster));
      parts.push(box(w + 0.3, 0.3, d + 0.3, "concreteDark", { y: 3.6 }));
      // awning + shop window + door
      parts.push(box(w - 0.6, 0.12, 1.2, v % 2 ? "carRed" : "carBlue", { y: 2.5, z: d / 2 + 0.55, rx: 0.2 }));
      parts.push(box(w - 2.2, 1.5, 0.08, "glass", { x: -0.6, y: 0.5, z: d / 2 }));
      parts.push(box(1.0, 2.0, 0.08, "woodDark", { x: w / 2 - 1.0, z: d / 2 }));
      windows(parts, w, d, 1, 3, 2.8, 0.6);
      return mergeParts(parts);
    }
    case "office": {
      const w = opts.width ?? 7;
      const d = opts.depth ?? 7;
      const floors = 4 + (v % 4);
      const h = floors * 3;
      parts.push(box(w, h, d, "concreteLight"));
      parts.push(box(w + 0.2, 0.4, d + 0.2, "concreteDark", { y: h }));
      parts.push(box(w * 0.4, 0.8, d * 0.4, "metalLight", { y: h + 0.4, x: w * 0.15 }));
      windows(parts, w, d, floors, 3, 1.0, 3, "sky");
      parts.push(box(2.4, 2.6, 0.1, "glassDark", { z: d / 2 }));
      return mergeParts(parts);
    }
    case "industrial": {
      const w = opts.width ?? 10;
      const d = opts.depth ?? 8;
      parts.push(box(w, 4.2, d, "metalLight"));
      parts.push(box(w, 0.9, d, "concreteDark", { y: 0 }));
      // sawtooth roof
      const teeth = Math.max(2, Math.round(w / 3));
      for (let i = 0; i < teeth; i += 1) parts.push(gableRoof(d + 0.2, w / teeth, 1.1, "roofGrey", { x: -w / 2 + (w / teeth) * (i + 0.5), y: 4.2, ry: Math.PI / 2 }));
      parts.push(box(3.2, 3.2, 0.1, "metalDark", { x: -w / 4, z: d / 2 }));
      // silo + chimney
      parts.push(cylinder(1.1, 1.1, 5.5, "concrete", { x: w / 2 + 1.4, z: -d / 4 }, 8));
      parts.push(cylinder(1.1, 0.1, 0.8, "concreteDark", { x: w / 2 + 1.4, y: 5.5, z: -d / 4 }, 8));
      parts.push(cylinder(0.35, 0.45, 7, "brick", { x: -w / 2 + 1, z: -d / 2 + 1 }, 8));
      return mergeParts(parts);
    }
  }
}

/** Footprint (width, depth) for a kind given the same options, for lot layout. Includes silo/awning allowances. */
export function cityBuildingFootprint(kind: CityBuildingKind, opts: CityBuildingOptions = {}): { width: number; depth: number } {
  const defaults = { house: [5, 6], shop: [7, 6], office: [7, 7], industrial: [10, 8] }[kind];
  const w = opts.width ?? defaults[0]!;
  const d = opts.depth ?? defaults[1]!;
  return kind === "industrial" ? { width: w + 3.5, depth: d } : { width: w, depth: d + (kind === "shop" ? 1.2 : 0) };
}
