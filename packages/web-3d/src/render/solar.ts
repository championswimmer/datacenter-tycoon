/** Solar arrays (#108): tiled, instanced panel tables. Array size tracks the on-site generation capacity param. */
import { BoxGeometry, Group, type BufferGeometry } from "three";
import { box, groupOf, instancesFrom, mergeParts, part } from "./geo";
import { getMaterials } from "./materials";

/** kW represented by one visual panel table (a table is ~20 physical panels). */
export const SOLAR_KW_PER_TABLE = 8;
export const SOLAR_MAX_TABLES = 320;
export const SOLAR_TABLE_W = 4; // along X
export const SOLAR_TABLE_D = 1.9; // along Z
const GAP_X = 0.35;
const GAP_Z = 1.5;

export interface SolarLayout {
  count: number;
  cols: number;
  rows: number;
  width: number;
  depth: number;
}

/** Pure sizing: how many tables and how they tile for `capacityKw`. */
export function solarLayout(capacityKw: number, kwPerTable = SOLAR_KW_PER_TABLE): SolarLayout {
  const kw = Number.isFinite(capacityKw) ? Math.max(0, capacityKw) : 0;
  const count = kw <= 0 ? 0 : Math.min(SOLAR_MAX_TABLES, Math.max(1, Math.ceil(kw / kwPerTable)));
  if (count === 0) return { count: 0, cols: 0, rows: 0, width: 0, depth: 0 };
  const cols = Math.max(1, Math.round(Math.sqrt((count * (SOLAR_TABLE_D + GAP_Z)) / (SOLAR_TABLE_W + GAP_X))));
  const rows = Math.ceil(count / cols);
  return {
    count,
    cols,
    rows,
    width: cols * SOLAR_TABLE_W + (cols - 1) * GAP_X,
    depth: rows * SOLAR_TABLE_D + (rows - 1) * GAP_Z,
  };
}

let panelGeo: BufferGeometry | null = null;

/** One tilted panel table with frame, cells and a stand. Shared; do not dispose. */
export function getSolarTableGeometry(): BufferGeometry {
  if (panelGeo) return panelGeo;
  const tilt = 0.5; // rotateX(+): the panel normal tilts toward +Z (the sun side), back edge higher
  const parts: BufferGeometry[] = [];
  // frame slab
  parts.push(part(new BoxGeometry(SOLAR_TABLE_W, 0.06, SOLAR_TABLE_D), "solarFrame", { y: 0.75, rx: tilt }));
  // cell field (slightly above the frame, in two halves so the panel reads as tiled)
  for (const sx of [-1, 1]) {
    parts.push(
      part(new BoxGeometry(SOLAR_TABLE_W / 2 - 0.12, 0.02, SOLAR_TABLE_D - 0.16), sx < 0 ? "solarCell" : "solarCellLight", {
        x: sx * (SOLAR_TABLE_W / 4),
        y: 0.8,
        z: 0.04,
        rx: tilt,
      }),
    );
  }
  // stand: two posts + back leg
  for (const sx of [-1.4, 1.4]) {
    parts.push(box(0.1, 0.8, 0.1, "metalDark", { x: sx, z: -0.7 }));
    parts.push(box(0.1, 0.35, 0.1, "metalDark", { x: sx, z: 0.7 }));
  }
  panelGeo = mergeParts(parts);
  panelGeo.name = "solar-table";
  return panelGeo;
}

/**
 * Build a solar array for `capacityKw`. One `InstancedMesh` (1 draw call); empty group for 0 kW. Origin is the array
 * centre on the ground; panels face +Z.
 */
export function buildSolarArray(capacityKw: number): Group {
  const layout = solarLayout(capacityKw);
  const g = groupOf("solar-array");
  g.userData = { ...layout, capacityKw };
  if (layout.count === 0) return g;
  const placements = Array.from({ length: layout.count }, (_, i) => {
    const r = Math.floor(i / layout.cols);
    const c = i % layout.cols;
    return {
      x: -layout.width / 2 + SOLAR_TABLE_W / 2 + c * (SOLAR_TABLE_W + GAP_X),
      z: -layout.depth / 2 + SOLAR_TABLE_D / 2 + r * (SOLAR_TABLE_D + GAP_Z),
    };
  });
  g.add(instancesFrom(getSolarTableGeometry(), getMaterials().palette, placements, "solar-tables"));
  return g;
}
