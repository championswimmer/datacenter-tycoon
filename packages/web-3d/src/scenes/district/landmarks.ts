/** District landmarks (#130): the power plant (cooling towers, stacks, turbine hall, substation, solar) and the fibre hub. */
import { Group } from "three";
import {
  buildCoolingTowerGeometry,
  buildFence,
  buildFiberHut,
  buildSignGeometry,
  buildSolarArray,
  buildSubstation,
  getMaterials,
  ROAD_TILE,
} from "../../render";
import { box, cylinder, groupOf, instancesFrom, mergeParts, meshOf } from "../../render/geo";
import type { TileRect } from "./districtGenerator";

export interface Landmark {
  group: Group;
  /** Steam sources (world-relative to the group origin): tower top positions. */
  steam: { x: number; y: number; z: number }[];
}

export const POWER_TOWER_HEIGHT = 24;

/** Power plant filling a `w × h` tile rectangle. Origin = rectangle centre, front (+Z) = south. */
export function buildPowerPlant(rect: TileRect): Landmark {
  const T = ROAD_TILE;
  const W = rect.w * T;
  const D = rect.h * T;
  const m = getMaterials().palette;
  const g = groupOf("power-plant");
  const steam: Landmark["steam"] = [];

  // Twin natural-draft cooling towers along the back (north) edge, like the cover art.
  const towerR = 7;
  const towers = [-W * 0.22, W * 0.22].map((x) => ({ x, z: -D / 2 + towerR + 4 }));
  g.add(instancesFrom(buildCoolingTowerGeometry({ height: POWER_TOWER_HEIGHT, baseRadius: towerR, segments: 20 }), m, towers, "plant-cooling-towers"));
  for (const t of towers) steam.push({ x: t.x, y: POWER_TOWER_HEIGHT, z: t.z });

  // Boiler house with two striped stacks, turbine hall with the sign.
  const hallZ = -D / 2 + towerR * 2 + 12;
  const parts = [
    box(30, 12, 15, "concreteLight", { x: -W * 0.05, z: hallZ }),
    box(30.6, 0.6, 15.6, "concreteDark", { x: -W * 0.05, y: 12, z: hallZ }),
    box(14, 20, 13, "metalLight", { x: -W * 0.05 - 24, z: hallZ - 1 }),
    box(14.4, 0.6, 13.4, "metalDark", { x: -W * 0.05 - 24, y: 20, z: hallZ - 1 }),
    box(0.4, 7, 0.4, "metalDark", { x: -W * 0.05 - 24, y: 20.6, z: hallZ - 1 }),
    box(26, 0.3, 4, "warning", { x: -W * 0.05, y: 7.6, z: hallZ + 7.6 }),
  ];
  for (const sx of [-1, 1]) {
    parts.push(cylinder(1.5, 2.1, 30, "concrete", { x: W * 0.36 + sx * 4.5, z: hallZ - 3 }, 14));
    parts.push(cylinder(1.55, 1.55, 3, "repair", { x: W * 0.36 + sx * 4.5, y: 27, z: hallZ - 3 }, 14));
    parts.push(cylinder(1.8, 1.8, 3, "white", { x: W * 0.36 + sx * 4.5, y: 23, z: hallZ - 3 }, 14));
  }
  g.add(meshOf(mergeParts(parts), m, "plant-buildings"));
  const sign = meshOf(buildSignGeometry({ text: "POWER PLANT", pixel: 0.34 }), m, "plant-sign");
  sign.position.set(-W * 0.05, 8.2, hallZ + 7.7);
  g.add(sign);

  const substation = buildSubstation(4000);
  substation.position.set(W / 2 - 14, 0, D / 2 - 16);
  g.add(substation);
  const solar = buildSolarArray(320);
  solar.position.set(-W / 2 + 18, 0, D / 2 - 14);
  g.add(solar);

  for (const [len, x, z, ry] of [
    [W - 2, 0, -D / 2 + 1, 0],
    [D - 2, -W / 2 + 1, 0, Math.PI / 2],
    [D - 2, W / 2 - 1, 0, Math.PI / 2],
  ] as const) {
    const fence = buildFence(len);
    fence.position.set(x, 0, z);
    fence.rotation.y = ry;
    g.add(fence);
  }
  return { group: g, steam };
}

/** Fibre hub: a larger fibre hut with a mast and dishes and a sign. Origin = rectangle centre. */
export function buildFiberHub(rect: TileRect): Landmark {
  const T = ROAD_TILE;
  const m = getMaterials().palette;
  const g = groupOf("fiber-hub");
  const hut = buildFiberHut();
  hut.scale.setScalar(2);
  hut.position.set(0, 0, 2);
  g.add(hut);
  const mast = [
    cylinder(0.25, 0.4, 20, "metal", { x: -7, z: -6 }, 8),
    box(2.4, 0.15, 0.15, "metalDark", { x: -7, y: 17, z: -6 }),
    box(2.0, 0.15, 0.15, "metalDark", { x: -7, y: 12, z: -6 }),
    box(1.2, 0.1, 1.2, "white", { x: -7, y: 20, z: -6, rx: 0.5 }),
  ];
  g.add(meshOf(mergeParts(mast), m, "fiber-mast"));
  const sign = meshOf(buildSignGeometry({ text: "FIBER HUB", pixel: 0.22 }), m, "fiber-sign");
  sign.position.set(2, 3.2, T * rect.h * 0.5 - 3);
  g.add(sign);
  const fence = buildFence(rect.w * T - 4);
  fence.position.set(0, 0, -rect.h * T * 0.5 + 2);
  g.add(fence);
  return { group: g, steam: [] };
}
