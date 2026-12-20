/** Procedural low-poly trees (#119): three palette-coloured variants, instanced by a deterministic scatter helper. */
import { IcosahedronGeometry, type BufferGeometry, type Group } from "three";
import { cone, cylinder, groupOf, instancesFrom, mergeParts, part } from "./geo";
import { getMaterials } from "./materials";
import { hash01 } from "./random";

export type TreeVariant = "oak" | "pine" | "poplar";
export const TREE_VARIANTS: readonly TreeVariant[] = ["oak", "pine", "poplar"];

/** Tree geometry (base at y = 0). Heights: oak ≈ 4.6, pine ≈ 6, poplar ≈ 6.4. Flat-shaded blobs and cones. */
export function buildTreeGeometry(variant: TreeVariant): BufferGeometry {
  switch (variant) {
    case "oak":
      return mergeParts([
        cylinder(0.22, 0.32, 1.9, "trunk", {}, 6),
        part(new IcosahedronGeometry(1.5, 0), "leaf", { y: 3.0 }),
        part(new IcosahedronGeometry(1.0, 0), "grassDark", { x: 0.9, y: 2.5, z: 0.4 }),
        part(new IcosahedronGeometry(0.9, 0), "grass", { x: -0.8, y: 3.5, z: -0.3 }),
      ]);
    case "pine":
      return mergeParts([
        cylinder(0.2, 0.28, 1.2, "trunk", {}, 6),
        cone(1.5, 2.2, "pine", { y: 1.0 }, 7),
        cone(1.2, 2.0, "pineLight", { y: 2.3 }, 7),
        cone(0.85, 1.8, "pine", { y: 3.6 }, 7),
        cone(0.5, 1.2, "pineLight", { y: 4.8 }, 7),
      ]);
    case "poplar":
      return mergeParts([
        cylinder(0.16, 0.22, 1.5, "trunk", {}, 6),
        part(new IcosahedronGeometry(0.95, 0), "leafDark", { y: 2.4, ry: 0.4 }).scale(0.8, 1.6, 0.8),
        part(new IcosahedronGeometry(0.6, 0), "leaf", { y: 5.0 }),
      ]);
  }
}

const cache = new Map<TreeVariant, BufferGeometry>();
export function getTreeGeometry(variant: TreeVariant): BufferGeometry {
  let g = cache.get(variant);
  if (!g) {
    g = buildTreeGeometry(variant);
    g.name = `tree-${variant}`;
    cache.set(variant, g);
  }
  return g;
}

export interface TreeScatterOptions {
  seed: number;
  /** Points (x, z) to plant at. Variant, scale and rotation derive from `hash(seed, index)`. */
  points: readonly { x: number; z: number }[];
  /** Fraction of each variant (oak, pine, poplar); defaults to an even mix. */
  mix?: readonly [number, number, number];
}

/** Plant trees at the given points: one `InstancedMesh` per variant (≤ 3 draw calls for any forest). */
export function buildForest({ seed, points, mix = [1, 1, 1] }: TreeScatterOptions): Group {
  const total = mix[0] + mix[1] + mix[2];
  const buckets: Record<TreeVariant, { x: number; z: number; ry: number; scale: number }[]> = { oak: [], pine: [], poplar: [] };
  points.forEach((p, i) => {
    const r = hash01(seed, i, 1) * total;
    const variant: TreeVariant = r < mix[0] ? "oak" : r < mix[0] + mix[1] ? "pine" : "poplar";
    buckets[variant].push({ x: p.x, z: p.z, ry: hash01(seed, i, 2) * Math.PI * 2, scale: 0.75 + hash01(seed, i, 3) * 0.6 });
  });
  const g = groupOf("forest");
  const m = getMaterials().palette;
  for (const v of TREE_VARIANTS) if (buckets[v].length) g.add(instancesFrom(getTreeGeometry(v), m, buckets[v], `trees-${v}`));
  g.userData = { count: points.length };
  return g;
}
