import { describe, expect, it } from "vitest";
import { REGION_CATALOG, regionGridRoads } from "@datacenter-tycoon/game-logic";
import { regionGridFor } from "../../testing/gameStates";
import { DISTRICT_MARGIN, LOT_PITCH, LOT_TILES, describeDistrict, generateDistrict, isRoad, lotTileRect, zoneAt, type District } from "./districtGenerator";
import { createRng, districtSeed, hashString } from "./rng";

const REGION_IDS = Object.keys(REGION_CATALOG);
const SEED = 1234;

const districtOf = (seed: number, id: string): District => generateDistrict(seed, id, regionGridFor(seed, id));

function cellDifference(a: District, b: District): number {
  const cols = Math.min(a.cols, b.cols);
  const rows = Math.min(a.rows, b.rows);
  let differing = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (zoneAt(a, c, r) !== zoneAt(b, c, r) || isRoad(a, c, r) !== isRoad(b, c, r)) differing += 1;
    }
  }
  return differing / (cols * rows);
}

describe("generateDistrict (#130, plan 057)", () => {
  it("covers the eight regions", () => {
    expect(REGION_IDS).toHaveLength(8);
  });

  it("same seed, region and grid always give the same district", () => {
    for (const id of REGION_IDS) {
      expect(districtOf(SEED, id)).toEqual(districtOf(SEED, id));
    }
  });

  it("matches the committed snapshot of every region (any generator change must be deliberate)", () => {
    expect(REGION_IDS.map((id) => describeDistrict(districtOf(SEED, id)))).toMatchInlineSnapshot(`
      [
        "us_east 155x85 grid=8x6 water=W infra=[n0,0 s7,0 s3,2 p5,5] plots=1220 trees=4013 sig=753ebc18",
        "us_west 121x74 grid=6x5 water=N infra=[s1,0 p5,0 n0,4 s4,4] plots=969 trees=2855 sig=ccfde7c7",
        "eu_west 138x96 grid=7x7 water=N infra=[s4,0 p0,3 n6,6] plots=1093 trees=3531 sig=d6501a83",
        "eu_central 138x96 grid=7x7 water=E infra=[n0,0 s3,0 n6,1 s1,4 p4,6] plots=1033 trees=4115 sig=d64870c2",
        "ap_northeast 155x85 grid=8x6 water=W infra=[n5,0 p0,1 c4,3 s2,5 n7,5] plots=1190 trees=3896 sig=ce6d4123",
        "ap_southeast 138x74 grid=7x5 water=S infra=[n0,0 c4,1 s1,4 p6,4] plots=1019 trees=3041 sig=48183099",
        "sa_east 121x85 grid=6x6 water=W infra=[s1,0 p5,1 c1,2 s3,2 n0,4 n4,5] plots=1086 trees=3259 sig=3d01d157",
        "me_central 155x74 grid=8x5 water=S infra=[p3,0 s6,1 c2,2 s5,3 n0,4 n7,4] plots=1037 trees=3269 sig=ffc574cd",
      ]
    `);
  });

  it("every region is a visibly different district", () => {
    const districts = REGION_IDS.map((id) => districtOf(SEED, id));
    expect(new Set(districts.map((d) => d.signature)).size).toBe(8);
    for (let i = 0; i < districts.length; i += 1) {
      for (let j = i + 1; j < districts.length; j += 1) expect(cellDifference(districts[i]!, districts[j]!)).toBeGreaterThan(0.1);
    }
  });

  it("a different game seed changes the layout of the same region", () => {
    expect(districtOf(1, "us_east").signature).not.toBe(districtOf(2, "us_east").signature);
  });

  it("hashes the game seed with the region id", () => {
    expect(districtSeed(5, "us_east")).not.toBe(districtSeed(5, "us_west"));
    expect(districtSeed(5, "us_east")).toBe(districtSeed(5, "us_east"));
    expect(hashString("a")).not.toBe(hashString("b"));
    const rng = createRng(9);
    const values = Array.from({ length: 5 }, () => rng.next());
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  describe.each(REGION_IDS)("%s", (id) => {
    const grid = regionGridFor(SEED, id);
    const d = generateDistrict(SEED, id, grid);

    it("places every game-logic lot, with its kind, on a uniform block between roads", () => {
      expect(d.lots).toHaveLength(grid.lots.length);
      expect(d.lots.map((l) => [l.id, l.col, l.row, l.kind])).toEqual(grid.lots.map((l) => [l.id, l.col, l.row, l.kind]));
      for (const lot of d.lots) {
        expect(lot.rect).toEqual(lotTileRect(lot.col, lot.row));
        expect(lot.rect.w).toBe(LOT_TILES.w);
        expect(lot.rect.h).toBe(LOT_TILES.h);
        expect(lot.world.maxX - lot.world.minX).toBe(LOT_TILES.w * d.tile);
        expect(lot.world.maxZ - lot.world.minZ).toBe(LOT_TILES.h * d.tile);
        // No road cell inside the lot; a road cell on every side of it.
        for (let r = lot.rect.row; r < lot.rect.row + lot.rect.h; r += 1) for (let c = lot.rect.col; c < lot.rect.col + lot.rect.w; c += 1) expect(isRoad(d, c, r)).toBe(false);
        for (let c = lot.rect.col; c < lot.rect.col + lot.rect.w; c += 1) {
          expect(isRoad(d, c, lot.rect.row - 1)).toBe(true);
          expect(isRoad(d, c, lot.rect.row + lot.rect.h)).toBe(true);
        }
        for (let r = lot.rect.row; r < lot.rect.row + lot.rect.h; r += 1) {
          expect(isRoad(d, lot.rect.col - 1, r)).toBe(true);
          expect(isRoad(d, lot.rect.col + lot.rect.w, r)).toBe(true);
        }
      }
      for (let i = 0; i < d.lots.length; i += 1) {
        for (let j = i + 1; j < d.lots.length; j += 1) {
          const a = d.lots[i]!.rect;
          const b = d.lots[j]!.rect;
          expect(a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h).toBe(false);
        }
      }
    });

    it("draws a road on every grid line (regionGridRoads), perimeter included, and nowhere else", () => {
      const segments = regionGridRoads(grid);
      expect(segments).toHaveLength(grid.rows + 1 + grid.cols + 1);
      expect(d.roadLines).toHaveLength(segments.length);
      const expected = new Set<string>();
      for (const seg of segments) {
        if (seg.orientation === "horizontal") {
          const row = DISTRICT_MARGIN + seg.position * LOT_PITCH.h;
          for (let c = DISTRICT_MARGIN + seg.from * LOT_PITCH.w; c <= DISTRICT_MARGIN + seg.to * LOT_PITCH.w; c += 1) expected.add(`${c},${row}`);
        } else {
          const col = DISTRICT_MARGIN + seg.position * LOT_PITCH.w;
          for (let r = DISTRICT_MARGIN + seg.from * LOT_PITCH.h; r <= DISTRICT_MARGIN + seg.to * LOT_PITCH.h; r += 1) expected.add(`${col},${r}`);
        }
      }
      for (const key of expected) {
        const [c, r] = key.split(",").map(Number);
        expect(isRoad(d, c!, r!)).toBe(true);
      }
      let roadCells = 0;
      for (let r = 0; r < d.rows; r += 1) for (let c = 0; c < d.cols; c += 1) if (isRoad(d, c, r)) roadCells += 1;
      expect(roadCells).toBe(expected.size);
      expect(d.roadLines.filter((l) => l.perimeter)).toHaveLength(4);
    });

    it("has a water edge in the margin and dresses the town without touching lots, roads or water", () => {
      expect(d.zones.filter((zone) => zone === "water").length).toBeGreaterThan(20);
      expect(d.blocks.some((b) => b.zone === "park")).toBe(true);
      expect(d.plots.length).toBeGreaterThan(40);
      expect(d.trees.length).toBeGreaterThan(150);
      for (const p of d.plots) {
        expect(isRoad(d, p.col, p.row)).toBe(false);
        expect(["water", "beach", "lot"]).not.toContain(zoneAt(d, p.col, p.row));
      }
      for (const p of d.plazas) expect(["water", "beach", "lot", "road"]).not.toContain(zoneAt(d, p.col, p.row));
      // Cosmetic trees never stand on a lot or on a road (world → tile).
      for (const t of d.trees) {
        const col = Math.round(t.x / d.tile + d.origin.col);
        const row = Math.round(t.z / d.tile + d.origin.row);
        expect(["lot", "road"]).not.toContain(zoneAt(d, col, row));
      }
    });
  });
});
