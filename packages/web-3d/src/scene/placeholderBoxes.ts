import { hash01 } from "./hash.js";

export const SPIKE_BOX_COUNT = 5_000;

export interface BoxLayoutOptions {
  count: number;
  /** Columns in the grid; rows are derived from `count`. */
  columns: number;
  /** Centre-to-centre distance in world units. */
  spacing: number;
  seed?: number;
}

export interface BoxLayout {
  /** 16 floats per instance, column-major (three.js `Matrix4.elements` order). */
  matrices: Float32Array;
  /** 3 floats per instance, linear RGB-ish palette index colours in [0, 1]. */
  colors: Float32Array;
  /** Half extents of the laid-out area in x and z (the grid is centred on the origin). */
  halfExtent: { x: number; z: number };
}

const PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [0.36, 0.78, 0.45], // grass green
  [1.0, 0.72, 0.28], // warm sun
  [0.34, 0.62, 0.95], // sky blue
  [0.93, 0.42, 0.33], // roof red
  [0.55, 0.58, 0.66], // rack grey
];

/**
 * Pure layout of placeholder boxes (the stand-in for racks) on a centred grid with hashed heights.
 * Used to prove one-`InstancedMesh` rendering at 5,000 instances; cosmetic only.
 */
export function layoutPlaceholderBoxes(options: BoxLayoutOptions): BoxLayout {
  const { count, columns, spacing, seed = 1 } = options;
  const rows = Math.ceil(count / columns);
  const matrices = new Float32Array(count * 16);
  const colors = new Float32Array(count * 3);
  const originX = ((columns - 1) * spacing) / 2;
  const originZ = ((rows - 1) * spacing) / 2;

  for (let i = 0; i < count; i += 1) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const height = 0.6 + hash01(seed, i, 1) * 1.8;
    const footprint = spacing * 0.7;
    const o = i * 16;
    // Scale (footprint, height, footprint) then translate so the box sits on y = 0.
    matrices[o + 0] = footprint;
    matrices[o + 5] = height;
    matrices[o + 10] = footprint;
    matrices[o + 12] = col * spacing - originX;
    matrices[o + 13] = height / 2;
    matrices[o + 14] = row * spacing - originZ;
    matrices[o + 15] = 1;

    const colour = PALETTE[Math.floor(hash01(seed, i, 2) * PALETTE.length)] ?? PALETTE[0]!;
    colors[i * 3 + 0] = colour[0];
    colors[i * 3 + 1] = colour[1];
    colors[i * 3 + 2] = colour[2];
  }

  return {
    matrices,
    colors,
    halfExtent: { x: originX + spacing / 2, z: originZ + spacing / 2 },
  };
}
