/**
 * Deterministic district generator (#130). Pure: `generateDistrict(gameSeed, regionId)` always returns the same tile
 * grid. The result is cosmetic client-side data and is NEVER stored in `GameState`.
 *
 * Layout (tile = `ROAD_TILE` = 8 m):
 *  - a campus zone for the player's datacenters in the middle: three bands (hyperscale / warehouse / garage slots, in a
 *    seed-dependent order) separated by roads, each slot fronting the road to its south;
 *  - a road lattice around it (ring roads, seed-dependent spacing), one water edge with a beach, a power plant, a fibre hub;
 *  - the remaining blocks are zoned (park / residential / commercial / industrial) and filled by a small
 *    wave-function-collapse step that picks houses, shops, offices, sheds, plazas and lawns with adjacency rules.
 *
 * World coordinates: x = (col - originCol) * tile, z = (row - originRow) * tile, origin = centre of the campus zone.
 */
import { ROAD_TILE } from "../../render/dimensions";
import type { CityBuildingKind } from "../../render/cityBuildings";
import { hash01 } from "../../render/random";
import { createRng, districtSeed, type Rng } from "./rng";

export const DISTRICT_TILE = ROAD_TILE;

export type LotClass = "garage" | "warehouse" | "hyperscale";
export const LOT_CLASSES: readonly LotClass[] = ["garage", "warehouse", "hyperscale"];

/**
 * Campus slot sizes in tiles (including room for the upgrade attachments around the shell at maximum upgrades; a test in
 * `lotModel.test.ts` checks the shell + max attachments fit).
 */
export const LOT_TILES: Readonly<Record<LotClass, { w: number; h: number }>> = {
  garage: { w: 5, h: 6 },
  warehouse: { w: 8, h: 6 },
  hyperscale: { w: 16, h: 10 },
};

export interface TileRect {
  col: number;
  row: number;
  w: number;
  h: number;
}

export type ZoneName =
  | "edge"
  | "road"
  | "water"
  | "beach"
  | "campus"
  | "park"
  | "residential"
  | "commercial"
  | "industrial"
  | "power"
  | "fiber";

export type Side = "N" | "E" | "S" | "W";

export interface TileCell {
  col: number;
  row: number;
}

export interface DistrictBlock {
  rect: TileRect;
  zone: ZoneName;
}

export interface CampusSlot {
  /** Stable index within the district's slot list. */
  index: number;
  lotClass: LotClass;
  rect: TileRect;
  /** Which band (0 = northmost) the slot sits in. */
  band: number;
  /** Fill order within its class: lower = filled first (closest to the zone centre). */
  rank: number;
  /** Road cell in front of (south of) the slot's centre. */
  frontage: TileCell;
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
  /** Hash of (gameSeed, regionId) that drove generation. */
  seed: number;
  cols: number;
  rows: number;
  tile: number;
  /** Tile coordinates (fractional) of the world origin: the centre of the campus zone. */
  origin: { col: number; row: number };
  /** Row-major zone of every cell. */
  zones: readonly ZoneName[];
  /** `roads[row][col]`. */
  roads: readonly (readonly boolean[])[];
  blocks: readonly DistrictBlock[];
  campusZone: TileRect;
  bands: readonly { lotClass: LotClass; rect: TileRect }[];
  slots: readonly CampusSlot[];
  powerPlant: { rect: TileRect; entry: TileCell };
  fiberHub: { rect: TileRect; entry: TileCell };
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

export interface WorldRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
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

// ── generation ───────────────────────────────────────────────────────────────

interface Segment {
  kind: "gap" | "road";
  start: number;
  len: number;
  /** For gaps in the campus zone: the band index (rows) or -1 (the zone's column gap). */
  band?: number;
  zone?: boolean;
}

/** Interior sizes of blocks going outward from the campus zone; the last one runs to the grid edge. */
function ringGaps(rng: Rng, total: number): number[] {
  const gaps: number[] = [];
  let remaining = total;
  let first = true;
  while (remaining > 0) {
    const g = first ? rng.int(6, 7) : rng.int(4, 7);
    first = false;
    if (remaining - g - 1 < 3) {
      gaps.push(remaining);
      break;
    }
    gaps.push(g);
    remaining -= g + 1;
  }
  return gaps;
}

function buildAxis(before: readonly number[], zone: readonly { len: number; band: number }[], after: readonly number[]): Segment[] {
  const segs: Segment[] = [];
  let pos = 0;
  const gap = (len: number, extra: Partial<Segment> = {}): void => {
    segs.push({ kind: "gap", start: pos, len, ...extra });
    pos += len;
  };
  const road = (): void => {
    segs.push({ kind: "road", start: pos, len: 1 });
    pos += 1;
  };
  // Every gap is followed by a road; the road after the innermost ring gap is the campus zone's boundary road.
  [...before].reverse().forEach((g) => {
    gap(g);
    road();
  });
  zone.forEach((z) => {
    gap(z.len, { zone: true, band: z.band });
    road();
  });
  after.forEach((g, i) => {
    gap(g);
    if (i < after.length - 1) road();
  });
  return segs;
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

const inRect = (rect: TileRect, col: number, row: number): boolean =>
  col >= rect.col && row >= rect.row && col < rect.col + rect.w && row < rect.row + rect.h;

function shuffled<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function generateDistrict(gameSeed: number, regionId: string): District {
  const seed = districtSeed(gameSeed, regionId);
  const rng = createRng(seed);

  // 1. Campus zone: three bands in a seed-dependent order.
  const zoneW = rng.pick([32, 34, 36]);
  const bandClasses = shuffled(rng, LOT_CLASSES);
  const waterSide = rng.pick<Side>(["N", "E", "S", "W"]);
  const plantSide = rng.pick<Side>((["N", "E", "S", "W"] as const).filter((s) => s !== waterSide));
  const ring = { N: rng.int(7, 9), S: rng.int(7, 9), E: rng.int(8, 10), W: rng.int(8, 10) };

  const rowSegs = buildAxis(
    ringGaps(rng, ring.N),
    bandClasses.map((c, band) => ({ len: LOT_TILES[c].h, band })),
    ringGaps(rng, ring.S),
  );
  const colSegs = buildAxis(ringGaps(rng, ring.W), [{ len: zoneW, band: -1 }], ringGaps(rng, ring.E));
  const rows = rowSegs.reduce((m, s) => Math.max(m, s.start + s.len), 0);
  const cols = colSegs.reduce((m, s) => Math.max(m, s.start + s.len), 0);

  const zoneCol = colSegs.find((s) => s.zone)!;
  const bandSegs = rowSegs.filter((s) => s.zone);
  const campusZone: TileRect = { col: zoneCol.start, row: bandSegs[0]!.start, w: zoneCol.len, h: bandSegs[bandSegs.length - 1]!.start + bandSegs[bandSegs.length - 1]!.len - bandSegs[0]!.start };
  const origin = { col: campusZone.col + campusZone.w / 2 - 0.5, row: campusZone.row + campusZone.h / 2 - 0.5 };

  // 2. Roads: every road segment is a full row / column of the lattice.
  const roadRow = new Array<boolean>(rows).fill(false);
  const roadCol = new Array<boolean>(cols).fill(false);
  for (const s of rowSegs) if (s.kind === "road") roadRow[s.start] = true;
  for (const s of colSegs) if (s.kind === "road") roadCol[s.start] = true;
  const roads: boolean[][] = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => roadRow[r]! || roadCol[c]!));

  // 3. Water edge with a beach; water cuts the roads.
  const zones: ZoneName[] = new Array<ZoneName>(rows * cols).fill("edge");
  const at = (c: number, r: number): number => r * cols + c;
  const along = waterSide === "N" || waterSide === "S" ? cols : rows;
  const ringOfWater = ring[waterSide];
  const baseDepth = rng.int(2, 3);
  for (let i = 0; i < along; i += 1) {
    const wobble = Math.floor(hash01(seed, i >> 1, 9) * 3) - 1;
    const depth = Math.max(1, Math.min(baseDepth + wobble, ringOfWater - 3));
    for (let k = 0; k <= depth; k += 1) {
      const c = waterSide === "W" ? k : waterSide === "E" ? cols - 1 - k : i;
      const r = waterSide === "N" ? k : waterSide === "S" ? rows - 1 - k : i;
      if (k < depth) {
        zones[at(c, r)] = "water";
        roads[r]![c] = false;
      } else if (!roads[r]![c]) {
        zones[at(c, r)] = "beach";
      }
    }
  }

  // 4. Blocks.
  const blocks: DistrictBlock[] = [];
  const rowGaps = rowSegs.filter((s) => s.kind === "gap");
  const colGaps = colSegs.filter((s) => s.kind === "gap");
  for (const rg of rowGaps) {
    for (const cg of colGaps) {
      const campus = cg.zone === true && rg.zone === true;
      blocks.push({ rect: { col: cg.start, row: rg.start, w: cg.len, h: rg.len }, zone: campus ? "campus" : "residential" });
    }
  }
  for (const b of blocks) {
    if (b.zone !== "campus") continue;
    for (const cell of rectCells(b.rect)) zones[at(cell.col, cell.row)] = "campus";
  }

  const waterCount = (rect: TileRect): number => rectCells(rect).filter((c) => zones[at(c.col, c.row)] === "water" || zones[at(c.col, c.row)] === "beach").length;
  const zoneCenter = { col: campusZone.col + campusZone.w / 2, row: campusZone.row + campusZone.h / 2 };
  const centreOf = (r: TileRect): { col: number; row: number } => ({ col: r.col + r.w / 2, row: r.row + r.h / 2 });
  const sideOf = (r: TileRect): Side | null => {
    if (r.row + r.h <= campusZone.row) return "N";
    if (r.row >= campusZone.row + campusZone.h) return "S";
    if (r.col + r.w <= campusZone.col) return "W";
    if (r.col >= campusZone.col + campusZone.w) return "E";
    return null;
  };
  // Special sites front the road to their south, so they cannot sit in the last row of blocks.
  const dry = blocks.filter((b) => b.zone !== "campus" && waterCount(b.rect) === 0 && b.rect.row + b.rect.h < rows);

  // 5. Power plant and fibre hub, bottom-aligned so they front the road to their south.
  const plantBlocks = dry
    .filter((b) => b.rect.h >= 6 && b.rect.w >= 9 && (sideOf(b.rect) === plantSide || sideOf(b.rect) === null))
    .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h || a.rect.row - b.rect.row || a.rect.col - b.rect.col);
  const plantBlock = plantBlocks[rng.int(0, Math.min(1, plantBlocks.length - 1))] ?? dry.slice().sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h)[0]!;
  const plantW = Math.min(plantBlock.rect.w, rng.int(9, 11));
  const plantH = Math.min(plantBlock.rect.h, 6);
  const plantRect: TileRect = {
    col: plantBlock.rect.col + rng.int(0, plantBlock.rect.w - plantW),
    row: plantBlock.rect.row + plantBlock.rect.h - plantH,
    w: plantW,
    h: plantH,
  };
  const fiberBlocks = dry
    .filter((b) => b !== plantBlock && b.rect.h >= 4 && b.rect.w >= 4)
    .sort((a, b) => {
      const da = Math.hypot(centreOf(a.rect).col - zoneCenter.col, centreOf(a.rect).row - zoneCenter.row);
      const db = Math.hypot(centreOf(b.rect).col - zoneCenter.col, centreOf(b.rect).row - zoneCenter.row);
      return da - db || a.rect.row - b.rect.row || a.rect.col - b.rect.col;
    });
  const fiberBlock = fiberBlocks[rng.int(0, Math.min(3, fiberBlocks.length - 1))]!;
  const fiberRect: TileRect = {
    col: fiberBlock.rect.col + rng.int(0, fiberBlock.rect.w - 3),
    row: fiberBlock.rect.row + fiberBlock.rect.h - 3,
    w: 3,
    h: 3,
  };
  for (const cell of rectCells(plantRect)) zones[at(cell.col, cell.row)] = "power";
  for (const cell of rectCells(fiberRect)) zones[at(cell.col, cell.row)] = "fiber";
  plantBlock.zone = "power";
  fiberBlock.zone = "fiber";

  // 6. Zone the other blocks.
  const plantCentre = centreOf(plantRect);
  for (const b of blocks) {
    if (b.zone === "campus" || b.zone === "power" || b.zone === "fiber") continue;
    const wc = waterCount(b.rect);
    if (wc > b.rect.w * b.rect.h * 0.5) {
      b.zone = "park"; // mostly shore: a lakeside park
      continue;
    }
    const c = centreOf(b.rect);
    const distCampus = Math.hypot(c.col - zoneCenter.col, c.row - zoneCenter.row);
    const distPlant = Math.hypot(c.col - plantCentre.col, c.row - plantCentre.row);
    const roll = rng.next();
    if (roll < 0.16) b.zone = "park";
    else if (distPlant < 16 && roll < 0.6) b.zone = "industrial";
    else if (distCampus < 24 && roll < 0.75) b.zone = "commercial";
    else b.zone = "residential";
  }
  if (!blocks.some((b) => b.zone === "park")) {
    const candidate = blocks
      .filter((b) => b.zone === "residential" || b.zone === "commercial")
      .sort((a, b) => Math.abs(b.rect.w * b.rect.h - 30) - Math.abs(a.rect.w * a.rect.h - 30) || a.rect.row - b.rect.row || a.rect.col - b.rect.col)
      .pop();
    if (candidate) candidate.zone = "park";
  }
  for (const b of blocks) {
    if (b.zone === "campus" || b.zone === "power" || b.zone === "fiber") continue;
    for (const cell of rectCells(b.rect)) {
      const z = zones[at(cell.col, cell.row)];
      if (z !== "water" && z !== "beach") zones[at(cell.col, cell.row)] = b.zone;
    }
  }

  // 7. Campus bands and slots.
  const bands = bandSegs.map((s, i) => ({ lotClass: bandClasses[i]!, rect: { col: campusZone.col, row: s.start, w: campusZone.w, h: s.len } }));
  const slots: CampusSlot[] = [];
  bands.forEach((band, bandIndex) => {
    const size = LOT_TILES[band.lotClass];
    const count = Math.floor(band.rect.w / size.w);
    const offset = Math.floor((band.rect.w - count * size.w) / 2);
    for (let j = 0; j < count; j += 1) {
      const rect: TileRect = { col: band.rect.col + offset + j * size.w, row: band.rect.row, w: size.w, h: size.h };
      slots.push({
        index: slots.length,
        lotClass: band.lotClass,
        rect,
        band: bandIndex,
        rank: 0,
        frontage: { col: rect.col + Math.floor(rect.w / 2), row: rect.row + rect.h },
      });
    }
  });
  for (const lotClass of LOT_CLASSES) {
    slots
      .filter((s) => s.lotClass === lotClass)
      .sort((a, b) => {
        const da = Math.hypot(centreOf(a.rect).col - zoneCenter.col, (centreOf(a.rect).row - zoneCenter.row) * 2);
        const db = Math.hypot(centreOf(b.rect).col - zoneCenter.col, (centreOf(b.rect).row - zoneCenter.row) * 2);
        return da - db || a.index - b.index;
      })
      .forEach((s, rank) => {
        s.rank = rank;
      });
  }

  // 8. Fill blocks: WFC for the city, trees, plazas.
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
    if (zone === "campus" || zone === "power" || zone === "fiber") continue;
    const blockedWater = (c: number, r: number): boolean => zones[at(c, r)] === "water" || zones[at(c, r)] === "beach" || inRect(plantRect, c, r) || inRect(fiberRect, c, r);
    if (zone === "park") {
      for (const cell of rectCells(b.rect)) {
        if (blockedWater(cell.col, cell.row)) continue;
        const roll = hash01(seed, cell.col, cell.row, 31);
        const centre = Math.abs(cell.col - (b.rect.col + (b.rect.w - 1) / 2)) < 1 && Math.abs(cell.row - (b.rect.row + (b.rect.h - 1) / 2)) < 1;
        if (centre || roll < 0.12) plazas.push(cell);
        else addTrees(cell.col, cell.row, roll < 0.7 ? 3 : 2, 40);
      }
      continue;
    }
    const tiles = collapseBlock(b.rect, blockedWater, nearRoad, zone as "residential" | "commercial" | "industrial", createRng(hash01(seed, b.rect.col, b.rect.row, 77) * 4294967296));
    for (let i = 0; i < tiles.length; i += 1) {
      const t = tiles[i]!;
      if (t < 0) continue;
      const col = b.rect.col + (i % b.rect.w);
      const row = b.rect.row + Math.floor(i / b.rect.w);
      if (t === LAWN) addTrees(col, row, 1 + Math.floor(hash01(seed, col, row, 5) * 3), 50);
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
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const edgeDist = Math.min(c, r, cols - 1 - c, rows - 1 - r);
      if (edgeDist > 1 || roads[r]![c]) continue;
      const z = zones[at(c, r)];
      if (z === "water" || z === "beach" || z === "campus" || z === "power" || z === "fiber") continue;
      if (plots.some((p) => p.col === c && p.row === r)) continue;
      addTrees(c, r, edgeDist === 0 ? 3 : 2, 90);
    }
  }

  const frontEntry = (rect: TileRect): TileCell => ({ col: rect.col + Math.floor(rect.w / 2), row: rect.row + rect.h });
  const district: District = {
    gameSeed,
    regionId,
    seed,
    cols,
    rows,
    tile: T,
    origin,
    zones,
    roads,
    blocks,
    campusZone,
    bands,
    slots,
    powerPlant: { rect: plantRect, entry: frontEntry(plantRect) },
    fiberHub: { rect: fiberRect, entry: frontEntry(fiberRect) },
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
  const codes: Record<string, number> = { edge: 0, road: 1, water: 2, beach: 3, campus: 4, park: 5, residential: 6, commercial: 7, industrial: 8, power: 9, fiber: 10 };
  d.zones.forEach((z, i) => mix(codes[z]! * 31 + (d.roads[Math.floor(i / d.cols)]![i % d.cols] ? 7 : 0)));
  for (const p of d.plots) {
    mix(p.col * 977 + p.row);
    mix(p.variant * 5 + p.quarterTurns);
    mix(p.kind.length);
  }
  for (const s of d.slots) mix(s.rect.col * 131 + s.rect.row + s.index);
  mix(d.trees.length);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** One-line description used in tests and debugging. */
export function describeDistrict(d: District): string {
  return `${d.regionId} ${d.cols}x${d.rows} water=${d.water.side} plant=${d.powerPlant.rect.col},${d.powerPlant.rect.row} bands=${d.bands.map((b) => b.lotClass[0]).join("")} plots=${d.plots.length} trees=${d.trees.length} sig=${d.signature}`;
}
