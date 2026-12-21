/**
 * Road tile set (#112): straight, corner, T, cross and end tiles with lane markings, plus sidewalks, parking lots and
 * fences, and a grid assembly helper (one `InstancedMesh` per tile kind → at most 5 draw calls for any layout).
 *
 * Directions use bit flags N = -Z, E = +X, S = +Z, W = -X.
 */
import { Group, type BufferGeometry } from "three";
import { box, floorPlane, groupOf, instancesFrom, mergeParts, meshOf } from "./geo";
import { getMaterials } from "./materials";
import { ROAD_TILE } from "./dimensions";

export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

export type RoadTileKind = "straight" | "corner" | "t" | "cross" | "end";

/** Canonical connections of each tile (rotation 0). */
export const CANONICAL_MASK: Readonly<Record<RoadTileKind, number>> = {
  straight: E | W,
  corner: S | E,
  t: E | S | W,
  cross: N | E | S | W,
  end: E,
};

const DIR_ORDER = [N, E, S, W];

/** Rotate a mask by `k` quarter turns of `rotation.y` (positive y rotation maps E → N → W → S). */
export function rotateMask(mask: number, k: number): number {
  let out = 0;
  DIR_ORDER.forEach((bit, i) => {
    if (mask & bit) out |= DIR_ORDER[(((i - k) % 4) + 4) % 4]!;
  });
  return out;
}

export interface RoadTileChoice {
  kind: RoadTileKind;
  /** Quarter turns about +Y (`rotation.y = quarterTurns * π/2`). */
  quarterTurns: number;
}

/** Choose the tile kind and rotation that realises a connection mask. `null` for an isolated cell (mask 0). */
export function roadTileForMask(mask: number): RoadTileChoice | null {
  const m = mask & 15;
  if (m === 0) return null;
  for (const kind of Object.keys(CANONICAL_MASK) as RoadTileKind[]) {
    for (let k = 0; k < 4; k += 1) {
      if (rotateMask(CANONICAL_MASK[kind], k) === m) return { kind, quarterTurns: k };
    }
  }
  return null;
}

/** Connection mask of cell (row, col) in a boolean road grid (rows = Z, cols = X). */
export function maskAt(grid: readonly (readonly boolean[])[], row: number, col: number): number {
  const at = (r: number, c: number): boolean => grid[r]?.[c] === true;
  if (!at(row, col)) return 0;
  return (at(row - 1, col) ? N : 0) | (at(row, col + 1) ? E : 0) | (at(row + 1, col) ? S : 0) | (at(row, col - 1) ? W : 0);
}

const T = ROAD_TILE;
const ROAD_W = 4.4; // asphalt width
const WALK = (T - ROAD_W) / 2; // sidewalk strip each side

function sidewalkCorner(sx: number, sz: number): BufferGeometry {
  return box(WALK, 0.18, WALK, "sidewalk", { x: sx * (T / 2 - WALK / 2), z: sz * (T / 2 - WALK / 2) });
}

/** Asphalt arm from the centre to an edge. */
function arm(dir: number): BufferGeometry {
  const half = T / 2;
  return rotateAroundY(box(half, 0.1, ROAD_W, "asphalt", { x: half / 2 }), DIR_ORDER.indexOf(dir));
}

function rotateAroundY(g: BufferGeometry, rot: number): BufferGeometry {
  // E-arm → arm in direction DIR_ORDER[rot] using +Y rotation convention where E → N for +90°; N index 0, E 1, S 2, W 3.
  // Needed turn from E (index 1): index i = 1 - k  ⇒ k = 1 - i.
  const k = (((1 - rot) % 4) + 4) % 4;
  g.rotateY((k * Math.PI) / 2);
  return g;
}

function dashes(length: number, swatch: "roadMarking" | "roadMarkingYellow", from: number, rot: number): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  for (let x = from; x + 0.6 <= from + length + 1e-6; x += 1.2) {
    out.push(rotateAroundY(floorPlane(0.6, 0.14, swatch, { x: x + 0.3, y: 0.11 }), rot));
  }
  return out;
}

function crosswalk(rot: number): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  for (let z = -ROAD_W / 2 + 0.4; z <= ROAD_W / 2 - 0.3; z += 0.7) out.push(rotateAroundY(floorPlane(0.7, 0.4, "roadMarking", { x: ROAD_W / 2 + 0.5, y: 0.115, z }), rot));
  return out;
}

/** `"low"`: flat layers instead of boxes (≈ 4× fewer triangles): the phone tier's district shows every road tile at once. */
export type RoadDetail = "high" | "low";

/** The low-detail tile: grass, asphalt, sidewalk and paint as stacked flat planes (no kerb walls, no hidden box faces). */
function buildLowRoadTileGeometry(kind: RoadTileKind): BufferGeometry {
  const mask = CANONICAL_MASK[kind];
  const half = T / 2;
  const parts: BufferGeometry[] = [floorPlane(T, T, "grassDark", { y: -0.001 }), floorPlane(ROAD_W, ROAD_W, "asphalt", { y: 0.1 })];
  for (const dir of DIR_ORDER) {
    if (mask & dir) {
      parts.push(rotateAroundY(floorPlane(half, ROAD_W, "asphalt", { x: half / 2, y: 0.1 }), DIR_ORDER.indexOf(dir)));
    } else {
      parts.push(rotateAroundY(floorPlane(WALK, T, "sidewalk", { x: T / 2 - WALK / 2, y: 0.18 }), DIR_ORDER.indexOf(dir)));
    }
  }
  const corners: [number, number, number, number][] = [
    [1, -1, E, N],
    [1, 1, E, S],
    [-1, 1, W, S],
    [-1, -1, W, N],
  ];
  for (const [sx, sz, a, b] of corners) if (mask & a && mask & b) parts.push(floorPlane(WALK, WALK, "sidewalk", { x: sx * (T / 2 - WALK / 2), y: 0.18, z: sz * (T / 2 - WALK / 2) }));
  for (const dir of DIR_ORDER.filter((d) => mask & d)) parts.push(...dashes(T / 2 - ROAD_W / 2 - 0.2, "roadMarkingYellow", ROAD_W / 2 + 0.2, DIR_ORDER.indexOf(dir)));
  return mergeParts(parts);
}

/** Build the geometry of one tile (canonical orientation). Tile is `ROAD_TILE` m square, centred on the origin. */
export function buildRoadTileGeometry(kind: RoadTileKind, detail: RoadDetail = "high"): BufferGeometry {
  if (detail === "low") return buildLowRoadTileGeometry(kind);
  const mask = CANONICAL_MASK[kind];
  const parts: BufferGeometry[] = [box(T, 0.06, T, "grassDark", { y: -0.06 })];
  // centre square
  parts.push(box(ROAD_W, 0.1, ROAD_W, "asphalt"));
  for (const dir of DIR_ORDER) if (mask & dir) parts.push(arm(dir));
  // Sidewalk: a full-length strip along every closed side (covers its corners) …
  for (const dir of DIR_ORDER) {
    if (mask & dir) continue;
    parts.push(rotateAroundY(box(WALK, 0.18, T, "sidewalk", { x: T / 2 - WALK / 2 }), DIR_ORDER.indexOf(dir)));
  }
  // … plus a corner block where both neighbouring sides are open (cross / T junctions).
  const corners: [number, number, number, number][] = [
    [1, -1, E, N],
    [1, 1, E, S],
    [-1, 1, W, S],
    [-1, -1, W, N],
  ];
  for (const [sx, sz, a, b] of corners) if (mask & a && mask & b) parts.push(sidewalkCorner(sx, sz));
  // lane markings
  const arms = DIR_ORDER.filter((d) => mask & d);
  for (const dir of arms) {
    const rot = DIR_ORDER.indexOf(dir);
    parts.push(...dashes(T / 2 - ROAD_W / 2 - 0.2, "roadMarkingYellow", ROAD_W / 2 + 0.2, rot));
    if (kind === "cross" || kind === "t") parts.push(...crosswalk(rot));
  }
  if (kind === "end") parts.push(rotateAroundY(floorPlane(0.14, ROAD_W - 0.6, "roadMarking", { x: -ROAD_W / 2 + 0.4, y: 0.11 }), 1));
  return mergeParts(parts);
}

const tileCache = new Map<string, BufferGeometry>();

export function getRoadTileGeometry(kind: RoadTileKind, detail: RoadDetail = "high"): BufferGeometry {
  const key = `${kind}:${detail}`;
  let g = tileCache.get(key);
  if (!g) {
    g = buildRoadTileGeometry(kind, detail);
    g.name = `road-${kind}`;
    tileCache.set(key, g);
  }
  return g;
}

export interface RoadGridOptions {
  tileSize?: number;
  /** Default `"high"`. */
  detail?: RoadDetail;
}

/**
 * Assemble any road layout from a boolean grid (rows = Z, cols = X, `true` = road). Returns a group with one
 * `InstancedMesh` per tile kind used. Grid is centred on the group origin. `userData.counts` lists tiles per kind.
 */
export function assembleRoadGrid(grid: readonly (readonly boolean[])[], { tileSize = T, detail = "high" }: RoadGridOptions = {}): Group {
  const rows = grid.length;
  const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const byKind = new Map<RoadTileKind, { x: number; z: number; ry: number; scale: number }[]>();
  const scale = tileSize / T;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const choice = roadTileForMask(maskAt(grid, r, c));
      if (!choice) continue;
      const list = byKind.get(choice.kind) ?? [];
      list.push({ x: (c - (cols - 1) / 2) * tileSize, z: (r - (rows - 1) / 2) * tileSize, ry: (choice.quarterTurns * Math.PI) / 2, scale });
      byKind.set(choice.kind, list);
    }
  }
  const g = groupOf("road-grid");
  const counts: Record<string, number> = {};
  const m = getMaterials().palette;
  for (const [kind, placements] of byKind) {
    counts[kind] = placements.length;
    g.add(instancesFrom(getRoadTileGeometry(kind, detail), m, placements, `roads-${kind}`));
  }
  g.userData = { counts, rows, cols, tileSize };
  return g;
}

/** Straight sidewalk strip (`length` × `width`). */
export function buildSidewalk(length: number, width = 2): Group {
  return groupOf("sidewalk", meshOf(mergeParts([box(length, 0.18, width, "sidewalk")]), getMaterials().palette, "sidewalk-slab"));
}

/** Asphalt parking lot with painted bays (`bays` per side, two rows facing each other). */
export function buildParkingLot(bays: number): Group {
  const bayW = 2.6;
  const bayD = 5;
  const w = bays * bayW + 1;
  const d = bayD * 2 + 5;
  const parts: BufferGeometry[] = [box(w, 0.08, d, "asphalt")];
  for (const side of [-1, 1]) {
    for (let i = 0; i <= bays; i += 1) {
      parts.push(floorPlane(0.1, bayD, "roadMarking", { x: -((bays * bayW) / 2) + i * bayW, y: 0.09, z: side * (2.5 + bayD / 2) }));
    }
  }
  const g = groupOf("parking-lot", meshOf(mergeParts(parts), getMaterials().palette, "parking-slab"));
  g.userData = { bays: bays * 2, width: w, depth: d };
  return g;
}

/** Chain-link style fence (posts + rails) along +X, `length` long, 1.8 m tall. */
export function buildFence(length: number): Group {
  const parts: BufferGeometry[] = [];
  const posts = Math.max(2, Math.ceil(length / 2) + 1);
  for (let i = 0; i < posts; i += 1) parts.push(box(0.08, 1.8, 0.08, "metalDark", { x: -length / 2 + (i * length) / (posts - 1) }));
  for (const y of [0.15, 0.9, 1.75]) parts.push(box(length, 0.05, 0.05, "metal", { y }));
  // mesh panel suggested by diagonal-ish thin bars every 0.5 m
  for (let x = -length / 2 + 0.25; x < length / 2; x += 0.5) parts.push(box(0.015, 1.5, 0.015, "metalLight", { x, y: 0.2 }));
  const g = groupOf("fence", meshOf(mergeParts(parts), getMaterials().palette, "fence-mesh"));
  g.userData = { length, posts };
  return g;
}
