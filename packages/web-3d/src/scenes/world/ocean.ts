/** Ocean for the world map (#124): a faceted, curved water surface (mostly one deep blue, a few lighter facets) plus a flat far plane, painted from the palette. */
import { BufferAttribute, BufferGeometry } from "three";
import { hash01 } from "../../render/random";
import { swatchUv, type SwatchName } from "../../render/palette";
import { WORLD_DEPTH, WORLD_WIDTH, worldCurve } from "./mapProjection";

/** The curved inner ocean extends to this multiple of the half extents (where `worldCurve` stops dropping). */
export const OCEAN_INNER_SCALE = 1.35;
const CELL = 5;

/** Non-indexed grid so each triangle can take its own swatch (a two-blue checker gives the faceted low-poly sea). */
export function buildOceanGeometry(): BufferGeometry {
  const halfW = (WORLD_WIDTH / 2) * OCEAN_INNER_SCALE;
  const halfD = (WORLD_DEPTH / 2) * OCEAN_INNER_SCALE;
  const cols = Math.round((halfW * 2) / CELL);
  const rows = Math.round((halfD * 2) / CELL);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const swatches: SwatchName[] = ["skyDeep", "water"];
  const pt = (c: number, r: number): [number, number, number] => {
    const x = -halfW + (c / cols) * halfW * 2;
    const z = -halfD + (r / rows) * halfD * 2;
    return [x, worldCurve(x, z), z];
  };
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = pt(c, r), b = pt(c + 1, r), d = pt(c, r + 1), e = pt(c + 1, r + 1);
      const flip = (c + r) % 2 === 0;
      const tris = flip ? [[a, d, b], [b, d, e]] : [[a, d, e], [a, e, b]];
      tris.forEach((tri, i) => {
        const [u, v] = swatchUv(swatches[hash01(c, r, i, 5) < 0.96 ? 0 : 1]!);
        for (const p of tri) {
          positions.push(...p!);
          normals.push(0, 1, 0);
          uvs.push(u, v);
        }
      });
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  g.name = "world-ocean";
  return g;
}

/** Flat plane that continues the ocean to the horizon, at the height the curve settles on. */
export function buildFarOceanGeometry(): BufferGeometry {
  const halfW = (WORLD_WIDTH / 2) * OCEAN_INNER_SCALE;
  const halfD = (WORLD_DEPTH / 2) * OCEAN_INNER_SCALE;
  const y = worldCurve(halfW, halfD);
  const R = 2600;
  const [u, v] = swatchUv("skyDeep");
  const positions = new Float32Array([-R, y, -R, -R, y, R, R, y, -R, R, y, -R, -R, y, R, R, y, R]);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array([u, v, u, v, u, v, u, v, u, v, u, v]), 2));
  g.name = "world-ocean-far";
  return g;
}
