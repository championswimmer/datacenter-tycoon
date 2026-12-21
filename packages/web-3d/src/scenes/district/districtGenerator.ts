/**
 * Deterministic district generator (#130, plan 057). Pure: `generateDistrict(gameSeed, regionId, grid)` always returns the
 * same tile grid for the same inputs. The result is client-side data and is NEVER stored in `GameState`.
 *
 * The LAYOUT SKELETON is game logic: `grid` is the region's `Region.grid` (cols × rows of lots with kinds) and the roads
 * run along its grid lines (`regionGridRoads`). This module only maps that skeleton onto the world and adds cosmetic
 * dressing around it:
 *
 *  - every lot is one uniform block of `LOT_TILES` (16 × 10 tiles = 128 × 80 m, big enough for the largest datacenter
 *    shell with every upgrade attachment); lots are separated by one road tile (`LOT_PITCH`), the perimeter included;
 *  - a margin of `DISTRICT_MARGIN` tiles around the grid is the town: one water edge with a beach, and city blocks
 *    (park / residential / commercial / industrial) filled by a small wave-function-collapse step, plus trees.
 *    All of it derives from `hash(gameSeed, regionId)` and never overlaps a lot or a road.
 *
 * World coordinates (tile = `ROAD_TILE` = 8 m): x = (col - origin.col) * tile, z = (row - origin.row) * tile, origin = centre
 * of the lot grid.
 */
import { regionGridRoads, type RegionLotKind } from "@datacenter-tycoon/game-logic";
import { ROAD_TILE } from "../../render/dimensions";
import type { CityBuildingKind } from "../../render/cityBuildings";
import { hash01 } from "../../render/random";
import { createRng, districtSeed, type Rng } from "./rng";

export const DISTRICT_TILE = ROAD_TILE;

/**
 * Size of every lot in tiles. Sized for the hyperscale shell plus its maximum upgrade attachments (a test in
 * `lotModel.test.ts` checks every shell style fits); smaller shells sit centred with cosmetic yard dressing around them.
 */
export const LOT_TILES = { w: 16, h: 10 } as const;
/** Lot + one road tile: the distance between two grid lines. */
export const LOT_PITCH = { w: LOT_TILES.w + 1, h: LOT_TILES.h + 1 } as const;
/** Tiles of town around the lot grid on every side. */
export const DISTRICT_MARGIN = 9;

export interface TileRect {
  col: number;
  row: number;
  w: number;
  h: number;
}

export type ZoneName = "edge" | "road" | "water" | "beach" | "lot" | "park" | "residential" | "commercial" | "industrial";

export type Side = "N" | "E" | "S" | "W";

export interface TileCell {
  col: number;
  row: number;
}

export interface WorldRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The part of `RenderRegionGrid` the generator needs (no occupancy: occupancy changes without regenerating the town). */
export interface DistrictGridInput {
  cols: number;
  rows: number;
  lots: readonly { id: string; col: number; row: number; kind: RegionLotKind }[];
}

/** One game-logic lot placed in the world. */
export interface DistrictLotSite {
  id: string;
  /** Grid position in lots. */
  col: number;
  row: number;
  kind: RegionLotKind;
  /** Interior tiles (the road tiles around it are not included). */
  rect: TileRect;
  /** World rectangle of the interior. */
  world: WorldRect;
  center: { x: number; z: number };
}

/** A road along one grid line, in tile coordinates (`regionGridRoads` mapped onto the tile grid). */
export interface DistrictRoadLine {
  orientation: "horizontal" | "vertical";
  /** Tile row (horizontal) or tile column (vertical) of the road. */
  line: number;
  /** Inclusive tile range along the road. */
  from: number;
  to: number;
  perimeter: boolean;
}

export interface DistrictBlock {
  rect: TileRect;
  zone: ZoneName;
}

export interface BuildingPlot {
  col: number;
  row: number;
  kind: CityBuildingKind;
  variant: number;
  /** Quarter turns about +Y; the model front (+Z) faces south at 0, east at 1, north at 2, west at 3. */
  quarterTurns: number;
}

export interface District {
  gameSeed: number;
  regionId: string;
  /** Hash of (gameSeed, regionId) that drove the cosmetic generation. */
  seed: number;
  /** Tile grid size (lot grid + margin). */
  cols: number;
  rows: number;
  tile: number;
  /** Tile coordinates (fractional) of the world origin: the centre of the lot grid. */
  origin: { col: number; row: number };
  /** Lot grid size. */
  grid: { cols: number; rows: number };
  /** Every lot of the region grid, row-major. */
  lots: readonly DistrictLotSite[];
  /** Roads on the grid lines. */
  roadLines: readonly DistrictRoadLine[];
  /** Tile rows / columns that are grid-line roads (sorted), for loops and routing. */
  gridLines: { rows: readonly number[]; cols: readonly number[] };
  /** Row-major zone of every cell. */
  zones: readonly ZoneName[];
  /** `roads[row][col]`. */
  roads: readonly (readonly boolean[])[];
  /** Cosmetic city blocks of the margin. */
  blocks: readonly DistrictBlock[];
  water: { side: Side };
  plots: readonly BuildingPlot[];
  /** Plaza / park-path cells (paved ground). */
  plazas: readonly TileCell[];
  /** Tree positions in world coordinates. */
  trees: readonly { x: number; z: number }[];
  /** Hash over everything above, for snapshot tests and cache keys. */
  signature: string;
}

// ── coordinate helpers ───────────────────────────────────────────────────────

export function cellIndex(d: Pick<District, "cols">, col: number, row: number): number {
  return row * d.cols + col;
}

export function zoneAt(d: District, col: number, row: number): ZoneName {
  if (col < 0 || row < 0 || col >= d.cols || row >= d.rows) return "edge";
  return d.zones[cellIndex(d, col, row)]!;
}

export function isRoad(d: District, col: number, row: number): boolean {
  return d.roads[row]?.[col] === true;
}

export function tileCenterX(d: Pick<District, "origin" | "tile">, col: number): number {
  return (col + 0.5 - d.origin.col - 0.5) * d.tile;
}

export function tileCenterZ(d: Pick<District, "origin" | "tile">, row: number): number {
  return (row + 0.5 - d.origin.row - 0.5) * d.tile;
}

/** World-space rectangle covered by a tile rectangle. */
export function rectToWorld(d: Pick<District, "origin" | "tile">, rect: TileRect): WorldRect {
  const minX = (rect.col - d.origin.col - 0.5) * d.tile;
  const minZ = (rect.row - d.origin.row - 0.5) * d.tile;
  return { minX, maxX: minX + rect.w * d.tile, minZ, maxZ: minZ + rect.h * d.tile };
}

/** World bounds of the whole generated grid. */
export function districtWorldRect(d: District): WorldRect {
  return rectToWorld(d, { col: 0, row: 0, w: d.cols, h: d.rows });
}

/** World bounds of the lot grid including its perimeter roads. */
export function lotGridWorldRect(d: District): WorldRect {
  const m = DISTRICT_MARGIN;
  return rectToWorld(d, { col: m, row: m, w: d.grid.cols * LOT_PITCH.w + 1, h: d.grid.rows * LOT_PITCH.h + 1 });
}

/** Tile coordinates of a lot's interior. */
export function lotTileRect(col: number, row: number): TileRect {
  return { col: DISTRICT_MARGIN + col * LOT_PITCH.w + 1, row: DISTRICT_MARGIN + row * LOT_PITCH.h + 1, w: LOT_TILES.w, h: LOT_TILES.h };
}

// Wave-function-collapse tile set for building plots.
const LAWN = 0;
const HOUSE = 1;
const SHOP = 2;
const OFFICE = 3;
const INDUSTRIAL = 4;
const PLAZA = 5;
const GARDEN = 6;
const TILE_COUNT = 7;
const bits = (...tiles: number[]): number => tiles.reduce((m, t) => m | (1 << t), 0);
const ALL = (1 << TILE_COUNT) - 1;
const COMPAT: readonly number[] = [
  ALL, // lawn
  bits(LAWN, HOUSE, SHOP, PLAZA, GARDEN), // house
  bits(LAWN, HOUSE, SHOP, OFFICE, PLAZA, GARDEN), // shop
  bits(LAWN, SHOP, OFFICE, INDUSTRIAL, PLAZA, GARDEN), // office
  bits(LAWN, OFFICE, INDUSTRIAL, PLAZA), // industrial
  ALL, // plaza
  ALL, // garden
];

type ZoneWeights = readonly [number, number, number, number, number, number, number];
const WEIGHTS: Readonly<Record<string, ZoneWeights>> = {
  //                lawn house shop office ind plaza garden
  residential: [1.6, 6, 1.1, 0.2, 0, 0.3, 1.4],
  commercial: [0.8, 0.6, 4, 3.4, 0.1, 0.9, 0.7],
  industrial: [1.2, 0, 0.1, 0.7, 6, 0.2, 0.2],
};

function collapseBlock(
  rect: TileRect,
  blocked: (col: number, row: number) => boolean,
  nearRoad: (col: number, row: number) => boolean,
  zone: "residential" | "commercial" | "industrial",
  rng: Rng,
): Int8Array {
  const { w, h } = rect;
  const base = WEIGHTS[zone]!;
  const weightsAt = (c: number, r: number): number[] => {
    const border = nearRoad(rect.col + c, rect.row + r);
    return base.map((wt, t) => {
      const building = t >= HOUSE && t <= INDUSTRIAL;
      return wt * (building ? (border ? 2 : 0.45) : t === LAWN || t === GARDEN ? (border ? 0.5 : 2.2) : 1);
    });
  };
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const cells = new Int32Array(w * h).fill(ALL);
    const active: boolean[] = [];
    for (let i = 0; i < w * h; i += 1) {
      const c = i % w;
      const r = Math.floor(i / w);
      active[i] = !blocked(rect.col + c, rect.row + r);
    }
    const stack: number[] = [];
    const propagate = (): boolean => {
      while (stack.length) {
        const i = stack.pop()!;
        const c = i % w;
        const r = Math.floor(i / w);
        let allowed = 0;
        for (let t = 0; t < TILE_COUNT; t += 1) if (cells[i]! & (1 << t)) allowed |= COMPAT[t]!;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= w || nr >= h) continue;
          const j = nr * w + nc;
          if (!active[j]) continue;
          const next = cells[j]! & allowed;
          if (next === 0) return false;
          if (next !== cells[j]) {
            cells[j] = next;
            stack.push(j);
          }
        }
      }
      return true;
    };
    let ok = true;
    for (;;) {
      let best = -1;
      let bestEntropy = 99;
      for (let i = 0; i < w * h; i += 1) {
        if (!active[i]) continue;
        const m = cells[i]!;
        const n = popcount(m);
        if (n > 1) {
          const e = n + rng.next() * 0.5;
          if (e < bestEntropy) {
            bestEntropy = e;
            best = i;
          }
        }
      }
      if (best < 0) break;
      const weights = weightsAt(best % w, Math.floor(best / w));
      let total = 0;
      for (let t = 0; t < TILE_COUNT; t += 1) if (cells[best]! & (1 << t)) total += weights[t]! + 0.001;
      let pickAt = rng.next() * total;
      let chosen = LAWN;
      for (let t = 0; t < TILE_COUNT; t += 1) {
        if (!(cells[best]! & (1 << t))) continue;
        pickAt -= weights[t]! + 0.001;
        chosen = t;
        if (pickAt <= 0) break;
      }
      cells[best] = 1 << chosen;
      stack.push(best);
      if (!propagate()) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const out = new Int8Array(w * h).fill(-1);
      for (let i = 0; i < w * h; i += 1) if (active[i]) out[i] = Math.log2(cells[i]!);
      return out;
    }
  }
  const out = new Int8Array(w * h).fill(LAWN);
  for (let i = 0; i < w * h; i += 1) if (blocked(rect.col + (i % w), rect.row + Math.floor(i / w))) out[i] = -1;
  return out;
}

function popcount(n: number): number {
  let c = 0;
  for (let m = n; m; m &= m - 1) c += 1;
  return c;
}

const rectCells = (rect: TileRect): TileCell[] => {
  const out: TileCell[] = [];
  for (let r = rect.row; r < rect.row + rect.h; r += 1) for (let c = rect.col; c < rect.col + rect.w; c += 1) out.push({ col: c, row: r });
  return out;
};

/** Splits `total` tiles into chunks of 7–11 (the last one absorbs the remainder). */
function chunks(rng: Rng, total: number): number[] {
  const out: number[] = [];
  let remaining = total;
  while (remaining > 0) {
    const g = rng.int(7, 11);
    if (remaining - g < 5) {
      out.push(remaining);
      break;
    }
    out.push(g);
    remaining -= g;
  }
  return out;
}

export function generateDistrict(gameSeed: number, regionId: string, gridInput: DistrictGridInput): District {
  const seed = districtSeed(gameSeed, regionId);
  const rng = createRng(seed);
  const M = DISTRICT_MARGIN;
  const gridCols = Math.max(0, gridInput.cols);
  const gridRows = Math.max(0, gridInput.rows);
  const gridW = gridCols * LOT_PITCH.w + 1;
  const gridH = gridRows * LOT_PITCH.h + 1;
  const cols = gridW + 2 * M;
  const rows = gridH + 2 * M;
  const origin = { col: M + (gridW - 1) / 2, row: M + (gridH - 1) / 2 };
  const waterSide = rng.pick<Side>(["N", "E", "S", "W"]);

  // 1. Roads on the grid lines, straight from game logic's `regionGridRoads`.
  const roads: boolean[][] = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
  const roadLines: DistrictRoadLine[] = [];
  const lineRows = new Set<number>();
  const lineCols = new Set<number>();
  for (const seg of regionGridRoads({ cols: gridCols, rows: gridRows })) {
    if (seg.orientation === "horizontal") {
      const row = M + seg.position * LOT_PITCH.h;
      const from = M + seg.from * LOT_PITCH.w;
      const to = M + seg.to * LOT_PITCH.w;
      for (let c = from; c <= to; c += 1) roads[row]![c] = true;
      lineRows.add(row);
      roadLines.push({ orientation: "horizontal", line: row, from, to, perimeter: seg.perimeter });
    } else {
      const col = M + seg.position * LOT_PITCH.w;
      const from = M + seg.from * LOT_PITCH.h;
      const to = M + seg.to * LOT_PITCH.h;
      for (let r = from; r <= to; r += 1) roads[r]![col] = true;
      lineCols.add(col);
      roadLines.push({ orientation: "vertical", line: col, from, to, perimeter: seg.perimeter });
    }
  }

  // 2. Zones: roads, lot interiors, then the margin.
  const zones: ZoneName[] = new Array<ZoneName>(rows * cols).fill("edge");
  const at = (c: number, r: number): number => r * cols + c;
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (roads[r]![c]) zones[at(c, r)] = "road";
  const base = { origin, tile: DISTRICT_TILE };
  const lots: DistrictLotSite[] = gridInput.lots.map((lot) => {
    const rect = lotTileRect(lot.col, lot.row);
    for (let r = rect.row; r < rect.row + rect.h; r += 1) for (let c = rect.col; c < rect.col + rect.w; c += 1) zones[at(c, r)] = "lot";
    const world = rectToWorld(base, rect);
    return { id: lot.id, col: lot.col, row: lot.row, kind: lot.kind, rect, world, center: { x: (world.minX + world.maxX) / 2, z: (world.minZ + world.maxZ) / 2 } };
  });

  // 3. Water edge with a beach, inside the margin (the grid and its roads are never touched).
  const along = waterSide === "N" || waterSide === "S" ? cols : rows;
  const baseDepth = rng.int(2, 3);
  for (let i = 0; i < along; i += 1) {
    const wobble = Math.floor(hash01(seed, i >> 1, 9) * 3) - 1;
    const depth = Math.max(1, Math.min(baseDepth + wobble, M - 3));
    for (let k = 0; k <= depth; k += 1) {
      const c = waterSide === "W" ? k : waterSide === "E" ? cols - 1 - k : i;
      const r = waterSide === "N" ? k : waterSide === "S" ? rows - 1 - k : i;
      if (k < depth) zones[at(c, r)] = "water";
      else if (zones[at(c, r)] === "edge") zones[at(c, r)] = "beach";
    }
  }

  // 4. City blocks: the four margin bands cut into chunks.
  const blocks: DistrictBlock[] = [];
  const addBand = (band: "N" | "S" | "W" | "E"): void => {
    const horizontal = band === "N" || band === "S";
    const total = horizontal ? cols : gridH;
    let cursor = horizontal ? 0 : M;
    for (const len of chunks(rng, total)) {
      const rect: TileRect =
        band === "N" ? { col: cursor, row: 0, w: len, h: M } :
        band === "S" ? { col: cursor, row: M + gridH, w: len, h: M } :
        band === "W" ? { col: 0, row: cursor, w: M, h: len } :
        { col: M + gridW, row: cursor, w: M, h: len };
      blocks.push({ rect, zone: "residential" });
      cursor += len;
    }
  };
  (["N", "S", "W", "E"] as const).forEach(addBand);

  const centreOf = (r: TileRect): { col: number; row: number } => ({ col: r.col + r.w / 2, row: r.row + r.h / 2 });
  const waterCount = (rect: TileRect): number => {
    let n = 0;
    for (let r = rect.row; r < rect.row + rect.h; r += 1) for (let c = rect.col; c < rect.col + rect.w; c += 1) if (zones[at(c, r)] === "water" || zones[at(c, r)] === "beach") n += 1;
    return n;
  };
  const station = lots.find((l) => l.kind === "power_station");
  const stationCentre = station ? centreOf(station.rect) : null;
  const gridCentre = { col: origin.col + 0.5, row: origin.row + 0.5 };
  for (const b of blocks) {
    if (waterCount(b.rect) > b.rect.w * b.rect.h * 0.5) {
      b.zone = "park"; // mostly shore: a lakeside park
      continue;
    }
    const c = centreOf(b.rect);
    const distStation = stationCentre ? Math.hypot(c.col - stationCentre.col, c.row - stationCentre.row) : Infinity;
    const roll = rng.next();
    if (roll < 0.16) b.zone = "park";
    else if (distStation < 22 && roll < 0.65) b.zone = "industrial";
    else if (Math.hypot(c.col - gridCentre.col, (c.row - gridCentre.row) * 1.6) < 60 && roll < 0.7) b.zone = "commercial";
    else b.zone = "residential";
  }
  if (!blocks.some((b) => b.zone === "park") && blocks.length > 0) {
    const candidate = blocks.filter((b) => b.zone === "residential" || b.zone === "commercial").sort((a, b) => a.rect.row - b.rect.row || a.rect.col - b.rect.col).pop();
    if (candidate) candidate.zone = "park";
  }
  for (const b of blocks) {
    for (let r = b.rect.row; r < b.rect.row + b.rect.h; r += 1) {
      for (let c = b.rect.col; c < b.rect.col + b.rect.w; c += 1) if (zones[at(c, r)] === "edge") zones[at(c, r)] = b.zone;
    }
  }

  // 5. Fill the blocks: WFC for the city, trees, plazas.
  const T = DISTRICT_TILE;
  const worldX = (c: number): number => (c - origin.col) * T;
  const worldZ = (r: number): number => (r - origin.row) * T;
  const isRoadCell = (c: number, r: number): boolean => roads[r]?.[c] === true;
  const nearRoad = (c: number, r: number): boolean => isRoadCell(c + 1, r) || isRoadCell(c - 1, r) || isRoadCell(c, r + 1) || isRoadCell(c, r - 1);
  const plots: BuildingPlot[] = [];
  const plazas: TileCell[] = [];
  const trees: { x: number; z: number }[] = [];
  const addTrees = (c: number, r: number, n: number, salt: number): void => {
    for (let k = 0; k < n; k += 1) {
      trees.push({
        x: worldX(c) + (hash01(seed, c, r, salt + k * 2) - 0.5) * T * 0.8,
        z: worldZ(r) + (hash01(seed, c, r, salt + k * 2 + 1) - 0.5) * T * 0.8,
      });
    }
  };
  const KINDS: Record<number, CityBuildingKind> = { [HOUSE]: "house", [SHOP]: "shop", [OFFICE]: "office", [INDUSTRIAL]: "industrial" };
  for (const b of blocks) {
    const zone = b.zone;
    const blocked = (c: number, r: number): boolean => zones[at(c, r)] === "water" || zones[at(c, r)] === "beach";
    if (zone === "park") {
      for (const cell of rectCells(b.rect)) {
        if (blocked(cell.col, cell.row)) continue;
        const roll = hash01(seed, cell.col, cell.row, 31);
        const centre = Math.abs(cell.col - (b.rect.col + (b.rect.w - 1) / 2)) < 1 && Math.abs(cell.row - (b.rect.row + (b.rect.h - 1) / 2)) < 1;
        if (centre || roll < 0.12) plazas.push(cell);
        else addTrees(cell.col, cell.row, roll < 0.7 ? 2 : 1, 40);
      }
      continue;
    }
    const tiles = collapseBlock(b.rect, blocked, nearRoad, zone as "residential" | "commercial" | "industrial", createRng(hash01(seed, b.rect.col, b.rect.row, 77) * 4294967296));
    for (let i = 0; i < tiles.length; i += 1) {
      const t = tiles[i]!;
      if (t < 0) continue;
      const col = b.rect.col + (i % b.rect.w);
      const row = b.rect.row + Math.floor(i / b.rect.w);
      if (t === LAWN) addTrees(col, row, 1 + Math.floor(hash01(seed, col, row, 5) * 2), 50);
      else if (t === GARDEN) addTrees(col, row, 1, 60);
      else if (t === PLAZA) plazas.push({ col, row });
      else {
        // face the nearest road: prefer south, then east, west, north (the camera sees south and east faces)
        let quarterTurns = Math.floor(hash01(seed, col, row, 6) * 4);
        const order: [number, number, number][] = [[0, 1, 0], [1, 0, 1], [-1, 0, 3], [0, -1, 2]];
        for (const [dc, dr, q] of order) {
          if (isRoadCell(col + dc, row + dr)) {
            quarterTurns = q;
            break;
          }
        }
        plots.push({ col, row, kind: KINDS[t]!, variant: Math.floor(hash01(seed, col, row, 7) * 6), quarterTurns });
      }
    }
  }
  // Forest along the dry grid edges (as in the cover art).
  const plotCells = new Set(plots.map((p) => p.row * cols + p.col));
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const edgeDist = Math.min(c, r, cols - 1 - c, rows - 1 - r);
      if (edgeDist > 1) continue;
      const z = zones[at(c, r)];
      if (z === "water" || z === "beach" || z === "road" || z === "lot") continue;
      if (plotCells.has(at(c, r))) continue;
      addTrees(c, r, edgeDist === 0 ? 2 : 1, 90);
    }
  }

  const district: District = {
    gameSeed,
    regionId,
    seed,
    cols,
    rows,
    tile: T,
    origin,
    grid: { cols: gridCols, rows: gridRows },
    lots,
    roadLines,
    gridLines: { rows: [...lineRows].sort((a, b) => a - b), cols: [...lineCols].sort((a, b) => a - b) },
    zones,
    roads,
    blocks,
    water: { side: waterSide },
    plots,
    plazas,
    trees,
    signature: "",
  };
  return { ...district, signature: signatureOf(district) };
}

function signatureOf(d: District): string {
  let h = 0x811c9dc5;
  const mix = (n: number): void => {
    h ^= n | 0;
    h = Math.imul(h, 0x01000193);
  };
  mix(d.cols);
  mix(d.rows);
  const codes: Record<string, number> = { edge: 0, road: 1, water: 2, beach: 3, lot: 4, park: 5, residential: 6, commercial: 7, industrial: 8 };
  d.zones.forEach((z) => mix(codes[z]!));
  for (const p of d.plots) {
    mix(p.col * 977 + p.row);
    mix(p.variant * 5 + p.quarterTurns);
    mix(p.kind.length);
  }
  for (const lot of d.lots) {
    mix(lot.col * 131 + lot.row);
    mix(lot.kind.length);
  }
  mix(d.trees.length);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** One-line description used in tests and debugging. */
export function describeDistrict(d: District): string {
  const kinds = d.lots.filter((l) => l.kind !== "buildable").map((l) => `${l.kind[0]}${l.col},${l.row}`).join(" ");
  return `${d.regionId} ${d.cols}x${d.rows} grid=${d.grid.cols}x${d.grid.rows} water=${d.water.side} infra=[${kinds}] plots=${d.plots.length} trees=${d.trees.length} sig=${d.signature}`;
}
