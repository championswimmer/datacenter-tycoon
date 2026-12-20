/**
 * Pure world-mesh builder (#124): Natural Earth 110m land (world-atlas TopoJSON) → one palette-coloured, extruded,
 * low-poly mesh with coastline shallows and foam rings. No I/O here so it is unit-testable; `build-world.ts` writes the GLB.
 */
import { ShapeUtils, Vector2 } from "three";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import {
  LAND_HEIGHT,
  lonLatToMapPx,
  mapPxToLonLat,
  mapPxToWorld,
  pctToWorld,
  worldCurve,
  MAP_PX_HEIGHT,
  MAP_PX_WIDTH,
} from "../../src/scenes/world/mapProjection";
import type { SwatchName } from "../../src/render/palette";
import { BIOME_SWATCHES, classifyBiome, swatchFor, type Biome } from "./biomes";
import { REGION_CITIES } from "./cities";
import { MeshBuilder } from "./meshBuilder";
import { dropClosingPoint, refine, signedArea, simplifyRing, type Pt, type TriMesh } from "./polygons";
import { createWarp, type Warp } from "./warp";

export interface BuildWorldOptions {
  /** Douglas–Peucker tolerance in 2D-map pixels. */
  simplifyPx: number;
  /** Islands with a smaller area (px²) are dropped, unless they hold a region city. */
  minIslandAreaPx: number;
  /** Top-surface triangles are refined until their edges are at most this long (px) so biome patches read. */
  maxEdgePx: number;
  /** Width of the shallow-water band and the foam band around coasts, world units. */
  shallowWidth: number;
  foamWidth: number;
  /** Underwater depth of the extrusion. */
  wallDepth: number;
}

export const DEFAULT_OPTIONS: BuildWorldOptions = {
  simplifyPx: 3.6,
  minIslandAreaPx: 26,
  maxEdgePx: 44,
  shallowWidth: 3.4,
  foamWidth: 1.0,
  wallDepth: 1.0,
};

export interface BuiltWorld {
  mesh: ReturnType<MeshBuilder["toTypedArrays"]>;
  stats: { polygons: number; landTriangles: number; wallQuads: number; foamQuads: number; vertices: number; triangles: number };
  /** Where each region city ended up (world x/z, no curvature) — must equal `pctToWorld(coordinates)`. */
  cityPositions: Record<string, { x: number; z: number }>;
}

interface Polygon {
  outer: Pt[];
  holes: Pt[][];
}

export function createRegionWarp(): Warp {
  const controls = Object.entries(REGION_CITIES).map(([id, city]) => {
    const region = REGION_CATALOG[id];
    if (!region) throw new Error(`Unknown region ${id}`);
    return {
      from: lonLatToMapPx(city.lon, city.lat),
      to: { x: (region.coordinates.x / 100) * MAP_PX_WIDTH, y: (region.coordinates.y / 100) * MAP_PX_HEIGHT },
    };
  });
  return createWarp(controls);
}

function pointInRing(p: Pt, ring: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function extractPolygons(topology: Topology, options: BuildWorldOptions): Polygon[] {
  const land = feature(topology, topology.objects.land as never) as unknown as {
    type: string;
    features?: { geometry: { type: string; coordinates: number[][][][] | number[][][] } }[];
    geometry?: { type: string; coordinates: number[][][][] | number[][][] };
  };
  const geometries = land.features ? land.features.map((f) => f.geometry) : [land.geometry!];
  const rawPolygons: number[][][][] = [];
  for (const g of geometries) {
    if (g.type === "MultiPolygon") rawPolygons.push(...(g.coordinates as number[][][][]));
    else if (g.type === "Polygon") rawPolygons.push(g.coordinates as number[][][]);
  }
  const cityPx = Object.values(REGION_CITIES).map((c) => {
    const p = lonLatToMapPx(c.lon, c.lat);
    return [p.x, p.y] as Pt;
  });
  const out: Polygon[] = [];
  for (const raw of rawPolygons) {
    const rings = raw.map((ring) => dropClosingPoint(ring.map(([lon, lat]) => {
      const p = lonLatToMapPx(lon!, lat!);
      return [p.x, p.y] as Pt;
    })));
    const outerRaw = rings[0]!;
    const meanLat = outerRaw.reduce((a, p) => a + mapPxToLonLat(p[0], p[1]).lat, 0) / outerRaw.length;
    if (meanLat < -60) continue; // Antarctica is not on the 2D map either
    const outer = simplifyRing(outerRaw, options.simplifyPx);
    if (outer.length < 3) continue;
    const holdsCity = cityPx.some((c) => pointInRing(c, outer));
    if (Math.abs(signedArea(outer)) < options.minIslandAreaPx && !holdsCity) continue;
    const holes = rings
      .slice(1)
      .map((ring) => simplifyRing(ring, options.simplifyPx))
      .filter((ring) => ring.length >= 3 && Math.abs(signedArea(ring)) > options.minIslandAreaPx * 2);
    out.push({ outer, holes });
  }
  return out;
}

function triangulate(poly: Polygon): TriMesh {
  const contour = poly.outer.map(([x, y]) => new Vector2(x, y));
  const holes = poly.holes.map((h) => h.map(([x, y]) => new Vector2(x, y)));
  const faces = ShapeUtils.triangulateShape(contour, holes);
  const vertices: Pt[] = [...poly.outer, ...poly.holes.flat()];
  return { vertices, triangles: faces.map((f) => [f[0]!, f[1]!, f[2]!] as [number, number, number]) };
}

const WALL_SWATCH: Readonly<Record<Biome, SwatchName>> = {
  snow: "white",
  tundra: "skyLight",
  desert: "dirt",
  mountain: "concreteDark",
  tropical: "plasterYellow",
  boreal: "plasterYellow",
  temperate: "plasterYellow",
};

export function buildWorld(topology: Topology, partial: Partial<BuildWorldOptions> = {}): BuiltWorld {
  const options = { ...DEFAULT_OPTIONS, ...partial };
  const warp = createRegionWarp();
  const polygons = extractPolygons(topology, options);
  const builder = new MeshBuilder();
  const stats = { polygons: polygons.length, landTriangles: 0, wallQuads: 0, foamQuads: 0, vertices: 0, triangles: 0 };

  const toWorld = (px: number, py: number): { x: number; z: number } => {
    const [wx, wy] = warp(px, py);
    return mapPxToWorld(wx, wy);
  };
  const topY = (x: number, z: number): number => LAND_HEIGHT + worldCurve(x, z);

  // 1. Land: triangulate, refine, colour by biome, extrude walls from the boundary edges.
  for (const poly of polygons) {
    const mesh = refine(triangulate(poly), options.maxEdgePx);
    const world = mesh.vertices.map(([px, py]) => toWorld(px, py));
    const edgeCount = new Map<string, { a: number; b: number; third: number; biome: Biome; n: number }>();
    for (const [ia, ib, ic] of mesh.triangles) {
      const [pa, pb, pc] = [mesh.vertices[ia]!, mesh.vertices[ib]!, mesh.vertices[ic]!];
      const cx = (pa[0] + pb[0] + pc[0]) / 3;
      const cy = (pa[1] + pb[1] + pc[1]) / 3;
      const { lon, lat } = mapPxToLonLat(cx, cy);
      const biome = classifyBiome(lon, lat);
      const swatch = swatchFor(biome, lon, lat);
      const ids = [ia, ib, ic].map((i) => {
        const w = world[i]!;
        return builder.vertex(w.x, topY(w.x, w.z), w.z, 0, 1, 0, swatch);
      }) as [number, number, number];
      builder.triangle(ids[0], ids[1], ids[2], 0, 1, 0);
      stats.landTriangles += 1;
      for (const [u, v, w] of [[ia, ib, ic], [ib, ic, ia], [ic, ia, ib]] as const) {
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        const seen = edgeCount.get(key);
        if (seen) seen.n += 1;
        else edgeCount.set(key, { a: u, b: v, third: w, biome, n: 1 });
      }
    }
    for (const edge of edgeCount.values()) {
      if (edge.n !== 1) continue;
      const a = world[edge.a]!;
      const b = world[edge.b]!;
      const t = world[edge.third]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      let nx = dz / len;
      let nz = -dx / len;
      if (nx * (t.x - a.x) + nz * (t.z - a.z) > 0) {
        nx = -nx;
        nz = -nz;
      }
      const swatch = WALL_SWATCH[edge.biome];
      const v0 = builder.vertex(a.x, topY(a.x, a.z), a.z, nx, 0, nz, swatch);
      const v1 = builder.vertex(b.x, topY(b.x, b.z), b.z, nx, 0, nz, swatch);
      const v2 = builder.vertex(b.x, worldCurve(b.x, b.z) - options.wallDepth, b.z, nx, 0, nz, swatch);
      const v3 = builder.vertex(a.x, worldCurve(a.x, a.z) - options.wallDepth, a.z, nx, 0, nz, swatch);
      builder.triangle(v0, v1, v2, nx, 0, nz);
      builder.triangle(v0, v2, v3, nx, 0, nz);
      stats.wallQuads += 1;
    }
  }

  // 2. Coast: shallow-water band and foam ring just above sea level, following the simplified outlines.
  const strip = (ring: Pt[], isHole: boolean, width: number, lift: number, swatch: SwatchName): void => {
    const pts = ring.map(([px, py]) => toWorld(px, py));
    const n = pts.length;
    const area = signedArea(pts.map((p) => [p.x, p.z] as Pt));
    const side = (isHole ? -1 : 1) * (area > 0 ? 1 : -1);
    const normals = pts.map((p, i) => {
      const prev = pts[(i + n - 1) % n]!;
      const next = pts[(i + 1) % n]!;
      const e = (a: typeof p, b: typeof p): [number, number] => {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        return [(side * dz) / len, (-side * dx) / len];
      };
      const n1 = e(prev, p);
      const n2 = e(p, next);
      let mx = n1[0] + n2[0];
      let mz = n1[1] + n2[1];
      const ml = Math.hypot(mx, mz);
      if (ml < 1e-6) return n2;
      mx /= ml;
      mz /= ml;
      const k = 1 / Math.max(0.5, mx * n2[0] + mz * n2[1]);
      return [mx * Math.min(k, 1.8), mz * Math.min(k, 1.8)] as [number, number];
    });
    const inset = 0.25;
    const vert = (i: number, outward: number): number => {
      const p = pts[i]!;
      const nn = normals[i]!;
      const x = p.x + nn[0] * outward;
      const z = p.z + nn[1] * outward;
      return builder.vertex(x, worldCurve(x, z) + lift, z, 0, 1, 0, swatch);
    };
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const a0 = vert(i, -inset);
      const a1 = vert(j, -inset);
      const b1 = vert(j, width);
      const b0 = vert(i, width);
      builder.triangle(a0, a1, b1, 0, 1, 0);
      builder.triangle(a0, b1, b0, 0, 1, 0);
      stats.foamQuads += 1;
    }
  };
  for (const poly of polygons) {
    strip(poly.outer, false, options.shallowWidth, 0.03, "sky");
    for (const hole of poly.holes) strip(hole, true, options.shallowWidth, 0.03, "sky");
  }
  for (const poly of polygons) {
    strip(poly.outer, false, options.foamWidth, 0.07, "cloud");
    for (const hole of poly.holes) strip(hole, true, options.foamWidth, 0.07, "cloud");
  }

  const cityPositions: BuiltWorld["cityPositions"] = {};
  for (const [id, city] of Object.entries(REGION_CITIES)) {
    const p = lonLatToMapPx(city.lon, city.lat);
    cityPositions[id] = toWorld(p.x, p.y);
  }
  const mesh = builder.toTypedArrays();
  stats.vertices = mesh.positions.length / 3;
  stats.triangles = mesh.indices.length / 3;
  return { mesh, stats, cityPositions };
}

/** Expected pin position of a region (world x/z, before curvature). */
export function regionPinWorld(regionId: string): { x: number; z: number } {
  const region = REGION_CATALOG[regionId]!;
  return pctToWorld(region.coordinates.x, region.coordinates.y);
}

export { BIOME_SWATCHES };
