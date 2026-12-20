/**
 * Modular building pieces (#114): wall segments with openings (windows / doors), glass panes, corner posts and roof
 * modules. Shells (`shells.ts`) assemble these per datacenter tier.
 *
 * Walls are built along local X, centred on x = 0, with the outward face toward +Z and thickness centred on z = 0.
 */
import type { BufferGeometry } from "three";
import { box, gableRoof, mergeParts } from "./geo";
import { WALL_THICKNESS } from "./dimensions";
import type { SwatchName } from "./palette";

export interface WallOpening {
  /** Centre along the wall (local X). */
  x: number;
  width: number;
  y0: number;
  y1: number;
  /** `true` → a glass pane + mullions fill the opening (window); `false` → an open doorway. */
  glass: boolean;
}

export interface WallOptions {
  length: number;
  height: number;
  thickness?: number;
  swatch: SwatchName;
  /** Swatch used below `baseHeight` (plinth band). */
  baseSwatch?: SwatchName;
  baseHeight?: number;
  /** Alternate two swatches in horizontal bands of this height (plank look). */
  plankSwatch?: SwatchName;
  plankHeight?: number;
  openings?: readonly WallOpening[];
}

export interface WallGeometries {
  solid: BufferGeometry;
  glass: BufferGeometry | null;
}

/** Wall with openings. Pieces never overlap an opening, so doorways are really open and windows really see through. */
export function buildWallGeometries(opts: WallOptions): WallGeometries {
  const { length, height, thickness = WALL_THICKNESS, swatch, baseSwatch, baseHeight = 0, plankSwatch, plankHeight = 0.45 } = opts;
  const solid: BufferGeometry[] = [];
  const glass: BufferGeometry[] = [];

  const swatchAt = (y: number): SwatchName => {
    if (baseSwatch && y < baseHeight) return baseSwatch;
    if (plankSwatch && Math.floor(y / plankHeight) % 2 === 1) return plankSwatch;
    return swatch;
  };
  const breaks = (y0: number, y1: number): number[] => {
    const set = new Set<number>([y0, y1]);
    if (baseSwatch && baseHeight > y0 && baseHeight < y1) set.add(baseHeight);
    if (plankSwatch) for (let y = Math.ceil(y0 / plankHeight) * plankHeight; y < y1 - 1e-6; y += plankHeight) if (y > y0 + 1e-6) set.add(Number(y.toFixed(4)));
    return [...set].sort((a, b) => a - b);
  };
  const block = (x0: number, x1: number, y0: number, y1: number): void => {
    if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
    const bs = breaks(y0, y1);
    for (let i = 0; i < bs.length - 1; i += 1) {
      const a = bs[i]!;
      const b = bs[i + 1]!;
      solid.push(box(x1 - x0, b - a, thickness, swatchAt((a + b) / 2), { x: (x0 + x1) / 2, y: a }));
    }
  };

  const openings = [...(opts.openings ?? [])].sort((a, b) => a.x - b.x);
  let cursor = -length / 2;
  for (const o of openings) {
    const x0 = Math.max(-length / 2, o.x - o.width / 2);
    const x1 = Math.min(length / 2, o.x + o.width / 2);
    block(cursor, x0, 0, height);
    block(x0, x1, 0, o.y0);
    block(x0, x1, o.y1, height);
    if (o.glass) {
      glass.push(box(x1 - x0, o.y1 - o.y0, 0.05, "glass", { x: (x0 + x1) / 2, y: o.y0 }));
      // frame: sill + head + mullions
      solid.push(box(x1 - x0 + 0.08, 0.08, thickness + 0.06, "metalDark", { x: (x0 + x1) / 2, y: o.y0 - 0.04 }));
      solid.push(box(x1 - x0 + 0.08, 0.08, thickness + 0.06, "metalDark", { x: (x0 + x1) / 2, y: o.y1 - 0.04 }));
      const bays = Math.max(1, Math.round((x1 - x0) / 1.6));
      for (let i = 0; i <= bays; i += 1) solid.push(box(0.07, o.y1 - o.y0, thickness + 0.04, "metalDark", { x: x0 + ((x1 - x0) * i) / bays, y: o.y0 }));
      solid.push(box(x1 - x0, 0.05, thickness + 0.04, "metalDark", { x: (x0 + x1) / 2, y: (o.y0 + o.y1) / 2 }));
    } else {
      // door frame (jambs + lintel)
      solid.push(box(0.12, o.y1, thickness + 0.06, "woodDark", { x: x0 - 0.06 }));
      solid.push(box(0.12, o.y1, thickness + 0.06, "woodDark", { x: x1 + 0.06 }));
    }
    cursor = x1;
  }
  block(cursor, length / 2, 0, height);
  return { solid: mergeParts(solid), glass: glass.length ? mergeParts(glass) : null };
}

/** Square corner post. Base at y = 0. */
export function buildCornerPost(height: number, swatch: SwatchName, size = WALL_THICKNESS + 0.1): BufferGeometry {
  return box(size, height + 0.05, size, swatch);
}

export interface FlatRoofOptions {
  width: number;
  depth: number;
  thickness?: number;
  overhang?: number;
  parapetHeight?: number;
  swatch?: SwatchName;
  parapetSwatch?: SwatchName;
}

/** Flat roof slab with an optional parapet. Base at y = 0 (the wall top). */
export function buildFlatRoofGeometry({ width, depth, thickness = 0.3, overhang = 0.3, parapetHeight = 0.6, swatch = "concreteDark", parapetSwatch = "concrete" }: FlatRoofOptions): BufferGeometry {
  const w = width + overhang * 2;
  const d = depth + overhang * 2;
  const parts: BufferGeometry[] = [box(w, thickness, d, swatch)];
  if (parapetHeight > 0) {
    const p = 0.25;
    parts.push(box(w, parapetHeight, p, parapetSwatch, { y: thickness, z: d / 2 - p / 2 }));
    parts.push(box(w, parapetHeight, p, parapetSwatch, { y: thickness, z: -d / 2 + p / 2 }));
    parts.push(box(p, parapetHeight, d - 2 * p, parapetSwatch, { x: w / 2 - p / 2, y: thickness }));
    parts.push(box(p, parapetHeight, d - 2 * p, parapetSwatch, { x: -w / 2 + p / 2, y: thickness }));
  }
  return mergeParts(parts);
}

/** Gable roof (ridge along X) with a ridge beam and eaves boards. Base at y = 0. */
export function buildGableRoofGeometry(width: number, depth: number, rise: number, swatch: SwatchName, trim: SwatchName = "woodDark"): BufferGeometry {
  return mergeParts([
    gableRoof(width, depth, rise, swatch),
    box(width + 0.1, 0.14, 0.2, trim, { y: rise - 0.02 }),
    box(width + 0.1, 0.12, 0.14, trim, { z: depth / 2 }),
    box(width + 0.1, 0.12, 0.14, trim, { z: -depth / 2 }),
  ]);
}

/** Small rooftop HVAC / vent box. */
export function buildRooftopUnit(): BufferGeometry {
  return mergeParts([box(1.8, 0.8, 1.2, "metalLight"), box(0.7, 0.14, 0.7, "metalDark", { x: -0.4, y: 0.8 }), box(0.5, 0.5, 0.5, "metal", { x: 0.55, y: 0.8 })]);
}
