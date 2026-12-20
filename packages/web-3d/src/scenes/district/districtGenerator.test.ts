import { describe, expect, it } from "vitest";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { LOT_TILES, describeDistrict, generateDistrict, isRoad, zoneAt, type District } from "./districtGenerator";
import { createRng, districtSeed, hashString } from "./rng";

const REGION_IDS = Object.keys(REGION_CATALOG);
const SEED = 1234;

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

describe("generateDistrict (#130)", () => {
  it("covers the eight regions", () => {
    expect(REGION_IDS).toHaveLength(8);
  });

  it("same seed and region always give the same district", () => {
    for (const id of REGION_IDS) {
      const a = generateDistrict(SEED, id);
      const b = generateDistrict(SEED, id);
      expect(b).toEqual(a);
    }
  });

  it("matches the committed snapshot of every region (any generator change must be deliberate)", () => {
    expect(REGION_IDS.map((id) => describeDistrict(generateDistrict(SEED, id)))).toMatchInlineSnapshot(`
      [
        "us_east 55x41 water=E plant=35,2 bands=hwg plots=354 trees=918 sig=219d4127",
        "us_west 50x42 water=E plant=18,2 bands=whg plots=208 trees=1239 sig=2d027c07",
        "eu_west 53x44 water=W plant=23,3 bands=wgh plots=420 trees=1081 sig=ecfe6466",
        "eu_central 52x43 water=E plant=18,3 bands=hgw plots=300 trees=1198 sig=bab26a57",
        "ap_northeast 56x42 water=S plant=47,27 bands=gwh plots=431 trees=1112 sig=83ea52fa",
        "ap_southeast 54x42 water=E plant=23,3 bands=wgh plots=388 trees=959 sig=0d0fa103",
        "sa_east 56x43 water=N plant=47,10 bands=whg plots=467 trees=1026 sig=aec44628",
        "me_central 57x43 water=E plant=20,2 bands=hgw plots=364 trees=1416 sig=afc3a150",
      ]
    `);
  });

  it("every region is a visibly different district", () => {
    const districts = REGION_IDS.map((id) => generateDistrict(SEED, id));
    expect(new Set(districts.map((d) => d.signature)).size).toBe(8);
    for (let i = 0; i < districts.length; i += 1) {
      for (let j = i + 1; j < districts.length; j += 1) expect(cellDifference(districts[i]!, districts[j]!)).toBeGreaterThan(0.15);
    }
  });

  it("a different game seed changes the layout of the same region", () => {
    expect(generateDistrict(1, "us_east").signature).not.toBe(generateDistrict(2, "us_east").signature);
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
    const d = generateDistrict(SEED, id);

    it("has a road lattice with the campus zone enclosed by roads", () => {
      const z = d.campusZone;
      for (let c = z.col - 1; c <= z.col + z.w; c += 1) {
        expect(isRoad(d, c, z.row - 1)).toBe(true);
        expect(isRoad(d, c, z.row + z.h)).toBe(true);
      }
      for (let r = z.row - 1; r <= z.row + z.h; r += 1) {
        expect(isRoad(d, z.col - 1, r)).toBe(true);
        expect(isRoad(d, z.col + z.w, r)).toBe(true);
      }
    });

    it("has campus slots inside the zone that front a road and never overlap", () => {
      const z = d.campusZone;
      for (const s of d.slots) {
        expect(s.rect.col).toBeGreaterThanOrEqual(z.col);
        expect(s.rect.col + s.rect.w).toBeLessThanOrEqual(z.col + z.w);
        expect(s.rect.w).toBe(LOT_TILES[s.lotClass].w);
        expect(isRoad(d, s.frontage.col, s.frontage.row)).toBe(true);
        for (let r = s.rect.row; r < s.rect.row + s.rect.h; r += 1) for (let c = s.rect.col; c < s.rect.col + s.rect.w; c += 1) expect(isRoad(d, c, r)).toBe(false);
      }
      for (let i = 0; i < d.slots.length; i += 1) {
        for (let j = i + 1; j < d.slots.length; j += 1) {
          const a = d.slots[i]!.rect;
          const b = d.slots[j]!.rect;
          expect(a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h).toBe(false);
        }
      }
      for (const lotClass of ["garage", "warehouse", "hyperscale"] as const) expect(d.slots.some((s) => s.lotClass === lotClass)).toBe(true);
    });

    it("has a water edge, a power plant and a fibre hub on dry land with road access", () => {
      expect(d.zones.filter((zone) => zone === "water").length).toBeGreaterThan(20);
      expect(d.zones.filter((zone) => zone === "power").length).toBe(d.powerPlant.rect.w * d.powerPlant.rect.h);
      expect(d.zones.filter((zone) => zone === "fiber").length).toBe(9);
      expect(isRoad(d, d.powerPlant.entry.col, d.powerPlant.entry.row)).toBe(true);
      expect(isRoad(d, d.fiberHub.entry.col, d.fiberHub.entry.row)).toBe(true);
    });

    it("has parks, buildings and trees, none on a road or in the water", () => {
      expect(d.blocks.some((b) => b.zone === "park")).toBe(true);
      expect(d.plots.length).toBeGreaterThan(100);
      expect(d.trees.length).toBeGreaterThan(300);
      for (const p of d.plots) {
        expect(isRoad(d, p.col, p.row)).toBe(false);
        expect(["water", "beach", "campus", "power", "fiber"]).not.toContain(zoneAt(d, p.col, p.row));
      }
    });
  });
});
