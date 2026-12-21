/**
 * Static district terrain (#130, plan 057): ground, water, the grid-line roads, the town's plots and trees, and the
 * region's infrastructure lots, assembled from the generated `District`. Everything repeated is instanced; the ground is
 * one merged mesh and so are all infrastructure props (one draw call for the lot). Draw calls ≈ 1 ground + ≤ 5 roads +
 * ≤ 12 building kinds + 3 trees + 1 infrastructure.
 */
import { Group, InstancedMesh, type Object3D } from "three";
import {
  assembleRoadGrid,
  buildCityBuilding,
  buildForest,
  getMaterials,
  type CityBuildingKind,
  type SwatchName,
} from "../../render";
import { floorPlane, groupOf, instancesFrom, mergeParts, meshOf } from "../../render/geo";
import { hash01 } from "../../render/random";
import {
  DISTRICT_TILE,
  districtWorldRect,
  tileCenterX,
  tileCenterZ,
  type District,
} from "./districtGenerator";
import { shuffledBy } from "./rng";
import { infrastructureAnchors, infrastructurePlacement, infrastructurePropFor } from "./infraProps";

export const CAMPUS_GROUND_Y = -0.34;
const WATER_Y = -0.3;

export interface Terrain {
  group: Group;
  /** Steam sources in district world coordinates. */
  steam: { x: number; y: number; z: number }[];
}

function groundSwatch(d: District, col: number, row: number, zone: string, plaza: boolean): SwatchName | null {
  if (plaza) return "sidewalk";
  const r = hash01(d.seed, col, row, 3);
  switch (zone) {
    case "park":
      return r < 0.3 ? "grassLight" : "grass";
    case "industrial":
      return r < 0.35 ? "concreteLight" : "concrete";
    case "beach":
      return r < 0.5 ? "sidewalk" : "dirt";
    case "water":
    case "lot":
    case "road":
      return null;
    default:
      return r < 0.22 ? "grassLight" : "grass";
  }
}

/**
 * Density thinning for the low (phone) tier: groups tagged `userData.thin = fraction` keep only that share of every
 * instanced mesh below them (`applyTierDensity` in the scene). Instance lists are shuffled deterministically, so a prefix
 * is a uniform sample of the region rather than a missing corner. The default view shows the whole lot grid, so on the
 * phone tier the whole town is drawn at once: 0.12 keeps the 5k-rack district under the 400k-triangle budget with headroom.
 */
export const LOW_TIER_DENSITY = 0.12;

export const FOREST_NAME = "district-forest";
export const ROADS_NAME = "district-roads";
/**
 * Terrain groups that stop casting shadows on the low (phone) tier: the shadow pass redraws every caster, and these are
 * most of the district's triangles. They still receive shadows from the campuses, so the lots keep their grounding.
 */
export const LOW_TIER_NO_CAST_GROUPS: readonly string[] = [FOREST_NAME, ROADS_NAME, "district-buildings"];

export interface TerrainOptions {
  /** The phone tier: flat road tiles (the district shows every one of them at once). */
  lowDetail?: boolean;
}

export function buildTerrain(d: District, options: TerrainOptions = {}): Terrain {
  const T = DISTRICT_TILE;
  const group = groupOf("district-terrain");
  const palette = getMaterials().palette;
  const plazas = new Set(d.plazas.map((p) => p.row * d.cols + p.col));

  // Ground: one merged mesh of flat tiles.
  const tiles = [];
  for (let row = 0; row < d.rows; row += 1) {
    for (let col = 0; col < d.cols; col += 1) {
      if (d.roads[row]![col]) continue;
      const zone = d.zones[row * d.cols + col]!;
      const x = tileCenterX(d, col);
      const z = tileCenterZ(d, row);
      if (zone === "water") tiles.push(floorPlane(T, T, "water", { x, y: WATER_Y, z }));
      else if (zone === "lot") continue; // lots are drawn below, one plane each
      else {
        const swatch = groundSwatch(d, col, row, zone, plazas.has(row * d.cols + col));
        if (swatch) tiles.push(floorPlane(T, T, swatch, { x, y: 0, z }));
      }
    }
  }
  // Lots: buildable ones are sunk grass (the campus pad / meadow marker sit on it); infrastructure lots are flush lawn
  // with a paved apron from the gate to the road.
  for (const lot of d.lots) {
    const w = lot.world.maxX - lot.world.minX;
    const depth = lot.world.maxZ - lot.world.minZ;
    if (lot.kind === "buildable") {
      tiles.push(floorPlane(w, depth, "grass", { x: lot.center.x, y: CAMPUS_GROUND_Y, z: lot.center.z }));
      continue;
    }
    tiles.push(floorPlane(w, depth, "grass", { x: lot.center.x, y: 0, z: lot.center.z }));
    const gate = infrastructureAnchors(lot, d.seed).gate;
    const apronDepth = lot.world.maxZ - gate.z;
    tiles.push(floorPlane(10, apronDepth, "concrete", { x: gate.x, y: 0.02, z: gate.z + apronDepth / 2 }));
  }
  const world = districtWorldRect(d);
  // Skirt beyond the grid, and open water beyond the water edge. The furthest zoom-out frames the whole lot grid, which on a
  // narrow phone shows ~1.5 km of ground above and below it: the skirt must outrun that (one quad, no extra triangles).
  const far = 2600;
  tiles.push(floorPlane(world.maxX - world.minX + 2 * far, world.maxZ - world.minZ + 2 * far, "grassDark", { x: (world.minX + world.maxX) / 2, y: -0.5, z: (world.minZ + world.maxZ) / 2 }));
  const w = d.water.side;
  const cx = (world.minX + world.maxX) / 2;
  const cz = (world.minZ + world.maxZ) / 2;
  const spanX = world.maxX - world.minX + 2 * far;
  const spanZ = world.maxZ - world.minZ + 2 * far;
  if (w === "N") tiles.push(floorPlane(spanX, far, "water", { x: cx, y: WATER_Y, z: world.minZ - far / 2 }));
  if (w === "S") tiles.push(floorPlane(spanX, far, "water", { x: cx, y: WATER_Y, z: world.maxZ + far / 2 }));
  if (w === "W") tiles.push(floorPlane(far, spanZ, "water", { x: world.minX - far / 2, y: WATER_Y, z: cz }));
  if (w === "E") tiles.push(floorPlane(far, spanZ, "water", { x: world.maxX + far / 2, y: WATER_Y, z: cz }));
  group.add(meshOf(mergeParts(tiles), palette, "district-ground"));

  // Roads: the road tile set assembled from the lattice, shifted so the campus zone is the world origin.
  const roads = assembleRoadGrid(d.roads, { tileSize: T, detail: options.lowDetail ? "low" : "high" });
  roads.position.set(((d.cols - 1) / 2 - (d.origin.col)) * T, 0, ((d.rows - 1) / 2 - d.origin.row) * T);
  roads.name = ROADS_NAME;
  group.add(roads);

  // Buildings: one InstancedMesh per kind × colour variant.
  const buckets = new Map<string, { kind: CityBuildingKind; variant: number; placements: { x: number; z: number; ry: number }[] }>();
  for (const p of shuffledBy(d.plots, d.seed ^ 0xb17d)) {
    const variant = p.variant % 3;
    const key = `${p.kind}:${variant}`;
    const bucket = buckets.get(key) ?? { kind: p.kind, variant, placements: [] };
    bucket.placements.push({ x: tileCenterX(d, p.col), z: tileCenterZ(d, p.row), ry: (p.quarterTurns * Math.PI) / 2 });
    buckets.set(key, bucket);
  }
  const buildings = groupOf("district-buildings");
  buildings.userData.thin = LOW_TIER_DENSITY;
  for (const [key, { kind, variant, placements }] of [...buckets].sort(([a], [b]) => a.localeCompare(b))) {
    const geometry = buildCityBuilding(kind, { variant, ...(kind === "industrial" ? { width: 4, depth: 6 } : {}) });
    geometry.name = `building-${key}`;
    buildings.add(instancesFrom(geometry, palette, placements, `buildings-${key}`));
  }
  group.add(buildings);

  // Infrastructure lots keep their prop's footprint and the gate apron clear; the rest of the lot is lawn with trees.
  const treePoints = [...d.trees];
  for (const lot of d.lots) {
    if (lot.kind === "buildable") continue;
    const { rect } = infrastructurePlacement(lot);
    const key = lot.col * 64 + lot.row;
    let i = 0;
    for (let x = lot.world.minX + 6; x < lot.world.maxX - 4; x += 14) {
      for (let z = lot.world.minZ + 6; z < lot.world.maxZ - 4; z += 14, i += 1) {
        const px = x + (hash01(d.seed, key, i, 1) - 0.5) * 9;
        const pz = z + (hash01(d.seed, key, i, 2) - 0.5) * 9;
        if (hash01(d.seed, key, i, 3) < 0.3) continue;
        if (px > rect.minX - 4 && px < rect.maxX + 4 && pz > rect.minZ - 4 && pz < lot.world.maxZ) continue;
        treePoints.push({ x: px, z: pz });
      }
    }
  }
  const forest = buildForest({ seed: d.seed, points: shuffledBy(treePoints, d.seed ^ 0x7ee5), mix: [3, 2, 1.5] });
  forest.name = FOREST_NAME;
  forest.userData.thin = LOW_TIER_DENSITY;
  group.add(forest);

  // Infrastructure lots: every prop merged into one mesh.
  const steam: Terrain["steam"] = [];
  const infraParts = [];
  for (const lot of d.lots) {
    if (lot.kind === "buildable") continue;
    const prop = infrastructurePropFor(lot.kind, d.seed, lot.id);
    const { origin } = infrastructurePlacement(lot);
    infraParts.push(prop.geometry.clone().translate(origin.x, 0, origin.z));
    steam.push(...infrastructureAnchors(lot, d.seed).stacks);
  }
  if (infraParts.length) {
    const infra = meshOf(mergeParts(infraParts), palette, "infrastructure-lots");
    group.add(infra);
  }

  group.traverse((o: Object3D) => {
    if ((o as InstancedMesh).isInstancedMesh) o.frustumCulled = false;
  });
  return { group, steam };
}
