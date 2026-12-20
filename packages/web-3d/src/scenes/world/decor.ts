/**
 * Decorative low-poly trees and mountains scattered over the land mesh (#124). Everything derives from the baked
 * mesh's biome swatches and `hash01(seed, …)`, so it is deterministic, never enters game state and needs no extra asset.
 */
import type { BufferGeometry } from "three";
import { cone, mergeParts } from "../../render/geo";
import { PALETTE_GRID, swatchIndex, type SwatchName } from "../../render/palette";
import { hash01 } from "../../render/random";
import type { TreeVariant } from "../../render/trees";

export interface DecorPlacement {
  x: number;
  y: number;
  z: number;
  ry: number;
  scale: number;
}

export interface Exclusion {
  x: number;
  z: number;
  radius: number;
}

export interface Decor {
  trees: Record<TreeVariant, DecorPlacement[]>;
  mountains: DecorPlacement[];
}

interface Density {
  /** Trees per square world unit. */
  trees: number;
  mix: readonly [number, number, number];
  /** Mountain peaks per square world unit. */
  peaks: number;
}

const DENSITY: Partial<Record<SwatchName, Density>> = {
  leaf: { trees: 0.2, mix: [3, 0, 2], peaks: 0 },
  leafDark: { trees: 0.26, mix: [3, 0, 2], peaks: 0 },
  grassDark: { trees: 0.2, mix: [0, 1, 0], peaks: 0 },
  grass: { trees: 0.05, mix: [3, 1, 2], peaks: 0 },
  grassLight: { trees: 0.025, mix: [3, 0, 2], peaks: 0 },
  dirtDark: { trees: 0.02, mix: [0, 1, 0], peaks: 0.075 },
  concreteDark: { trees: 0, mix: [0, 0, 0], peaks: 0.1 },
};

const BY_CELL = new Map<number, Density>(
  (Object.entries(DENSITY) as [SwatchName, Density][]).map(([name, d]) => [swatchIndex(name), d]),
);

const MAX_TREES = 1700;
const MAX_PEAKS = 220;

/** Palette cell index encoded in a vertex UV. */
function cellOfUv(u: number, v: number): number {
  return Math.floor(v * PALETTE_GRID) * PALETTE_GRID + Math.floor(u * PALETTE_GRID);
}

export function scatterDecor(land: BufferGeometry, exclusions: readonly Exclusion[], seed = 4242): Decor {
  const pos = land.getAttribute("position");
  const nrm = land.getAttribute("normal");
  const uv = land.getAttribute("uv");
  const index = land.getIndex();
  const decor: Decor = { trees: { oak: [], pine: [], poplar: [] }, mountains: [] };
  const triCount = index ? index.count / 3 : pos.count / 3;
  const excluded = (x: number, z: number): boolean => exclusions.some((e) => (x - e.x) ** 2 + (z - e.z) ** 2 < e.radius * e.radius);
  for (let t = 0; t < triCount; t += 1) {
    const ia = index ? index.getX(t * 3) : t * 3;
    const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    if (nrm.getY(ia) < 0.9 || nrm.getY(ib) < 0.9 || nrm.getY(ic) < 0.9) continue; // top faces only
    const density = BY_CELL.get(cellOfUv(uv.getX(ia), uv.getY(ia)));
    if (!density) continue;
    const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
    const bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib);
    const cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);
    const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
    const place = (kind: "tree" | "peak", n: number, k: number): DecorPlacement | null => {
      let u = hash01(seed, t, n, k * 3 + 1);
      let v = hash01(seed, t, n, k * 3 + 2);
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const x = ax + (bx - ax) * u + (cx - ax) * v;
      const z = az + (bz - az) * u + (cz - az) * v;
      if (excluded(x, z)) return null;
      return {
        x,
        y: ay + (by - ay) * u + (cy - ay) * v,
        z,
        ry: hash01(seed, t, n, k * 3 + 3) * Math.PI * 2,
        scale: kind === "tree" ? 0.26 + hash01(seed, t, n, 99) * 0.22 : 0.55 + hash01(seed, t, n, 98) * 0.7,
      };
    };
    const expectTrees = area * density.trees;
    const treeCount = Math.floor(expectTrees) + (hash01(seed, t, 7) < expectTrees % 1 ? 1 : 0);
    const mixTotal = density.mix[0] + density.mix[1] + density.mix[2];
    for (let k = 0; k < treeCount && mixTotal > 0; k += 1) {
      const p = place("tree", 1, k);
      if (!p) continue;
      const roll = hash01(seed, t, 5, k) * mixTotal;
      const variant: TreeVariant = roll < density.mix[0] ? "oak" : roll < density.mix[0] + density.mix[1] ? "pine" : "poplar";
      decor.trees[variant].push(p);
    }
    const expectPeaks = area * density.peaks;
    const peakCount = Math.floor(expectPeaks) + (hash01(seed, t, 8) < expectPeaks % 1 ? 1 : 0);
    for (let k = 0; k < peakCount; k += 1) {
      const p = place("peak", 2, k);
      if (p) decor.mountains.push(p);
    }
  }
  // Thin out deterministically if the biome map ever produces too much (keeps draw cost bounded).
  const total = decor.trees.oak.length + decor.trees.pine.length + decor.trees.poplar.length;
  if (total > MAX_TREES) {
    const keep = MAX_TREES / total;
    for (const variant of ["oak", "pine", "poplar"] as const) decor.trees[variant] = decor.trees[variant].filter((_, i) => hash01(seed, i, 31) < keep);
  }
  if (decor.mountains.length > MAX_PEAKS) {
    const keep = MAX_PEAKS / decor.mountains.length;
    decor.mountains = decor.mountains.filter((_, i) => hash01(seed, i, 32) < keep);
  }
  return decor;
}

/** A small low-poly massif: two grey cones with snow caps. Base at y = 0, about 4 units tall at scale 1. */
export function buildMountainGeometry(): BufferGeometry {
  const peak = (r: number, h: number, x: number, z: number) => [
    cone(r, h, "concreteDark", { x, z }, 6),
    cone(r * 0.5, h * 0.32, "white", { x, y: h * 0.7, z }, 6),
  ];
  const g = mergeParts([...peak(1.9, 4.2, 0, 0), ...peak(1.3, 2.8, 1.5, 0.9)]);
  g.name = "world-mountain";
  return g;
}

