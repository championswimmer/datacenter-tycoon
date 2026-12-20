/** Cooling towers (lathe geometry) and dry coolers (#109), chosen by cooling type so upgrades visibly change the yard. */
import { Group, LatheGeometry, Vector2, type BufferGeometry } from "three";
import type { CoolingType } from "@datacenter-tycoon/game-logic";
import { box, cylinder, groupOf, instancesFrom, mergeParts, meshOf, part } from "./geo";
import { getMaterials } from "./materials";

export interface CoolingTowerOptions {
  height?: number;
  baseRadius?: number;
  segments?: number;
}

/** Hyperbolic natural-draft cooling tower (profile revolved with `LatheGeometry`). Base at y = 0. */
export function buildCoolingTowerGeometry({ height = 9, baseRadius = 3, segments = 12 }: CoolingTowerOptions = {}): BufferGeometry {
  const waistY = height * 0.72;
  const waistR = baseRadius * 0.62;
  const topR = baseRadius * 0.7;
  const pts: Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i += 1) {
    const y = (i / steps) * height;
    // Parabolic approximation of the hyperbolic profile: minimum radius at the waist, widening to base and top.
    const below = y < waistY;
    const edgeR = below ? baseRadius : topR;
    const dist = below ? waistY : height - waistY;
    const t = (y - waistY) / dist;
    pts.push(new Vector2(waistR + (edgeR - waistR) * t * t, y));
  }
  // thickness at the lip: close the rim
  pts.push(new Vector2(pts[pts.length - 1]!.x - 0.18, height));
  const shell = part(new LatheGeometry(pts, segments), "concrete");
  const rim = cylinder(topR + 0.02, topR + 0.02, 0.18, "concreteDark", { y: height - 0.1 }, segments);
  const basin = cylinder(baseRadius + 0.5, baseRadius + 0.5, 0.35, "concreteDark", {}, segments);
  return mergeParts([shell, rim, basin]);
}

/** Box dry cooler with a row of fans on top. Footprint `2.6 × 1.4`. */
export function buildDryCoolerGeometry(fans = 2): BufferGeometry {
  const w = 1.3 * fans;
  const parts: BufferGeometry[] = [
    box(w, 0.9, 1.4, "metalLight", { y: 0.5 }),
    ...[-0.55, 0.55].map((z) => box(w + 0.06, 0.06, 0.1, "metalDark", { y: 0.5, z })),
  ];
  for (let i = 0; i < fans; i += 1) {
    const x = -w / 2 + 0.65 + i * 1.3;
    parts.push(cylinder(0.5, 0.5, 0.08, "metalDark", { x, y: 1.4 }, 10));
    parts.push(cylinder(0.42, 0.42, 0.1, "black", { x, y: 1.42 }, 10));
    parts.push(box(0.72, 0.04, 0.12, "metal", { x, y: 1.5 }));
  }
  // legs
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(box(0.1, 0.5, 0.1, "metalDark", { x: sx * (w / 2 - 0.1), z: sz * 0.55 }));
  return mergeParts(parts);
}

/** Closed-loop chiller block with blue/copper pipes (liquid cooling). */
export function buildChillerGeometry(): BufferGeometry {
  return mergeParts([
    box(4, 1.8, 1.8, "concreteLight", { y: 0.3 }),
    box(4.1, 0.15, 1.9, "metalDark", { y: 2.1 }),
    cylinder(0.3, 0.3, 1.2, "skyDeep", { x: -1.4, y: 2.2 }),
    cylinder(0.3, 0.3, 1.2, "copper", { x: 1.4, y: 2.2 }),
    box(3.2, 0.14, 0.14, "skyDeep", { y: 3.2, z: 0.3 }),
    box(3.2, 0.14, 0.14, "copper", { y: 3.2, z: -0.3 }),
    box(0.9, 1.3, 0.1, "metalDark", { y: 0.5, z: 0.95 }),
  ]);
}

const DRY_COOLER_STEP = 2.8;
const LIQUID_TOWER_STEP = 9;
const HYBRID_TOWER_STEP = 6;

export interface CoolingPlantLayout {
  towers: number;
  dryCoolers: number;
  chillers: number;
  width: number;
  depth: number;
}

/** Pure mapping from cooling type (+ optional size factor) to what the yard contains. */
export function coolingPlantLayout(coolingType: CoolingType, scale = 1): CoolingPlantLayout {
  const s = Math.max(1, Math.round(scale));
  const make = (towers: number, dryCoolers: number, chillers: number, towerStep: number, depth: number): CoolingPlantLayout => ({
    towers,
    dryCoolers,
    chillers,
    width: towers * towerStep + dryCoolers * DRY_COOLER_STEP,
    depth,
  });
  switch (coolingType) {
    case "liquid":
      return make(2 * s, 0, s, LIQUID_TOWER_STEP, 11);
    case "hybrid":
      return make(s, 2 * s, 0, HYBRID_TOWER_STEP, 6);
    case "air":
    default:
      return make(0, 3 * s, 0, 0, 2.4);
  }
}

/**
 * Cooling yard for a cooling type: air → rows of dry coolers; hybrid → one tower plus dry coolers; liquid → twin hyperbolic
 * towers plus a chiller block. Instanced per element kind. Origin = yard centre on the ground.
 */
export function buildCoolingPlant(coolingType: CoolingType, scale = 1): Group {
  const layout = coolingPlantLayout(coolingType, scale);
  const m = getMaterials().palette;
  const g = groupOf(`cooling-${coolingType}`);
  g.userData = { coolingType, ...layout };
  let x = -layout.width / 2;
  if (layout.towers > 0) {
    const liquid = coolingType === "liquid";
    const step = liquid ? LIQUID_TOWER_STEP : HYBRID_TOWER_STEP;
    const tower = buildCoolingTowerGeometry({ height: liquid ? 11 : 6.5, baseRadius: liquid ? 3.2 : 2.2 });
    g.add(instancesFrom(tower, m, Array.from({ length: layout.towers }, (_, i) => ({ x: x + step / 2 + i * step, z: 0 })), "cooling-towers"));
    x += step * layout.towers;
  }
  if (layout.dryCoolers > 0) {
    g.add(
      instancesFrom(
        buildDryCoolerGeometry(2),
        m,
        Array.from({ length: layout.dryCoolers }, (_, i) => ({ x: x + DRY_COOLER_STEP / 2 + i * DRY_COOLER_STEP, z: 0 })),
        "dry-coolers",
      ),
    );
  }
  if (layout.chillers > 0) {
    const chiller = meshOf(buildChillerGeometry(), m, "chiller");
    chiller.position.set(0, 0, -(layout.depth / 2 + 1));
    g.add(chiller);
  }
  return g;
}
