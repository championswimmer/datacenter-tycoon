/**
 * Static district terrain (#130): ground tiles, water, roads, plots, trees and landmarks assembled from the generated
 * `District`. Everything repeated is instanced; the ground is one merged mesh. Draw calls ≈ 1 ground + ≤ 5 roads +
 * ≤ 12 building kinds + 3 trees + landmarks.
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
  rectToWorld,
  tileCenterX,
  tileCenterZ,
  type District,
} from "./districtGenerator";
import { buildFiberHub, buildPowerPlant } from "./landmarks";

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
    case "power":
    case "fiber":
      return "concrete";
    case "beach":
      return r < 0.5 ? "sidewalk" : "dirt";
    case "water":
    case "campus":
    case "road":
      return null;
    default:
      return r < 0.22 ? "grassLight" : "grass";
  }
}

export const FOREST_NAME = "district-forest";
export const ROADS_NAME = "district-roads";
/**
 * Terrain groups that stop casting shadows on the low (phone) tier: the shadow pass redraws every caster, and these are
 * most of the district's triangles. They still receive shadows from the campuses, so the lots keep their grounding.
 */
export const LOW_TIER_NO_CAST_GROUPS: readonly string[] = [FOREST_NAME, ROADS_NAME, "district-buildings"];

export function buildTerrain(d: District): Terrain {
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
      else if (zone === "campus") tiles.push(floorPlane(T, T, "grass", { x, y: CAMPUS_GROUND_Y, z }));
      else {
        const swatch = groundSwatch(d, col, row, zone, plazas.has(row * d.cols + col));
        if (swatch) tiles.push(floorPlane(T, T, swatch, { x, y: 0, z }));
      }
    }
  }
  const world = districtWorldRect(d);
  // Skirt beyond the grid, and open water beyond the water edge.
  const far = 600;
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
  const roads = assembleRoadGrid(d.roads, { tileSize: T });
  roads.position.set(((d.cols - 1) / 2 - (d.origin.col)) * T, 0, ((d.rows - 1) / 2 - d.origin.row) * T);
  roads.name = ROADS_NAME;
  group.add(roads);

  // Buildings: one InstancedMesh per kind × colour variant.
  const buckets = new Map<string, { kind: CityBuildingKind; variant: number; placements: { x: number; z: number; ry: number }[] }>();
  for (const p of d.plots) {
    const variant = p.variant % 3;
    const key = `${p.kind}:${variant}`;
    const bucket = buckets.get(key) ?? { kind: p.kind, variant, placements: [] };
    bucket.placements.push({ x: tileCenterX(d, p.col), z: tileCenterZ(d, p.row), ry: (p.quarterTurns * Math.PI) / 2 });
    buckets.set(key, bucket);
  }
  const buildings = groupOf("district-buildings");
  for (const [key, { kind, variant, placements }] of [...buckets].sort(([a], [b]) => a.localeCompare(b))) {
    const geometry = buildCityBuilding(kind, { variant, ...(kind === "industrial" ? { width: 4, depth: 6 } : {}) });
    geometry.name = `building-${key}`;
    buildings.add(instancesFrom(geometry, palette, placements, `buildings-${key}`));
  }
  group.add(buildings);

  const forest = buildForest({ seed: d.seed, points: d.trees, mix: [3, 2, 1.5] });
  forest.name = FOREST_NAME;
  group.add(forest);

  // Landmarks.
  const steam: Terrain["steam"] = [];
  const plantRect = rectToWorld(d, d.powerPlant.rect);
  const plant = buildPowerPlant(d.powerPlant.rect);
  plant.group.position.set((plantRect.minX + plantRect.maxX) / 2, 0, (plantRect.minZ + plantRect.maxZ) / 2);
  group.add(plant.group);
  for (const s of plant.steam) steam.push({ x: s.x + plant.group.position.x, y: s.y, z: s.z + plant.group.position.z });

  const hubRect = rectToWorld(d, d.fiberHub.rect);
  const hub = buildFiberHub(d.fiberHub.rect);
  hub.group.position.set((hubRect.minX + hubRect.maxX) / 2, 0, (hubRect.minZ + hubRect.maxZ) / 2);
  group.add(hub.group);

  group.traverse((o: Object3D) => {
    if ((o as InstancedMesh).isInstancedMesh) o.frustumCulled = false;
  });
  return { group, steam };
}
