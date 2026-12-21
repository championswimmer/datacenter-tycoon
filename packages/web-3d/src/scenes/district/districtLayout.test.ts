import { Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { REGION_CATALOG, regionLotAutoPickOrder } from "@datacenter-tycoon/game-logic";
import { regionGridFor } from "../../testing/gameStates";
import { DISTRICT_TILE, LOT_TILES, generateDistrict } from "./districtGenerator";
import { lotAtPoint, layoutDistrict, lotReservedRect, orderDatacenters, pickDistrict, type DatacenterLotInput, type DistrictLot } from "./districtLayout";
import { CATALOG_GRID, maxLotExtents } from "./lotModel";

const SPECS: Record<string, DatacenterLotInput["grid"]> = { garage: CATALOG_GRID.garage, warehouse: CATALOG_GRID.warehouse, hyperscale: CATALOG_GRID.hyperscale };
const dc = (id: string, specId: string, builtAtTick: number, lotId: string): DatacenterLotInput => ({ id, specId, builtAtTick, lotId, grid: SPECS[specId]! });

function overlaps(a: DistrictLot["rect"], b: DistrictLot["rect"]): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
}

describe("lot sizing", () => {
  it.each(["garage", "warehouse", "hyperscale"] as const)("the uniform lot holds a %s shell and its maximum upgrade attachments", (style) => {
    const e = maxLotExtents(style);
    expect(e.maxX - e.minX).toBeLessThanOrEqual(LOT_TILES.w * DISTRICT_TILE);
    expect(e.maxZ - e.minZ).toBeLessThanOrEqual(LOT_TILES.h * DISTRICT_TILE);
  });
});

describe("layoutDistrict", () => {
  const grid = regionGridFor(2024, "eu_west");
  const district = generateDistrict(2024, "eu_west", grid);
  const buildable = regionLotAutoPickOrder({ ...grid, lots: [...grid.lots] });
  const styles = ["hyperscale", "warehouse", "garage"];
  // Every third buildable lot, so datacenters do NOT sit in auto-pick order: the layout must follow the lotId.
  const many = buildable.filter((_, i) => i % 3 === 0).map((lot, i) => dc(`dc-${i + 1}`, styles[i % 3]!, i, lot.id));

  it("puts every datacenter on its own persisted lot, centred on that lot's world rectangle", () => {
    const layout = layoutDistrict(district, many);
    expect(layout.lots).toHaveLength(many.length);
    for (const input of many) {
      const lot = layout.lotByDatacenter.get(input.id)!;
      const site = district.lots.find((l) => l.id === input.lotId)!;
      expect(lot.lotId).toBe(input.lotId);
      expect(lot.rect).toEqual(site.world);
      // The reserved ground (shell + max attachments) sits inside the lot.
      const r = lotReservedRect(lot.style, lot.origin);
      expect(r.minX).toBeGreaterThanOrEqual(site.world.minX);
      expect(r.maxX).toBeLessThanOrEqual(site.world.maxX);
      expect(r.minZ).toBeGreaterThanOrEqual(site.world.minZ);
      expect(r.maxZ).toBeLessThanOrEqual(site.world.maxZ);
    }
    for (let i = 0; i < layout.lots.length; i += 1) {
      for (let j = i + 1; j < layout.lots.length; j += 1) expect(overlaps(layout.lots[i]!.rect, layout.lots[j]!.rect)).toBe(false);
    }
  });

  it("never invents lots: free + occupied buildable lots = the grid's buildable lots, and infrastructure lots stay out", () => {
    const layout = layoutDistrict(district, many);
    const free = new Set(layout.freeLots.map((l) => l.lotId));
    const taken = new Set(layout.lots.map((l) => l.lotId));
    expect(new Set([...free, ...taken])).toEqual(new Set(buildable.map((l) => l.id)));
    expect([...free].some((id) => taken.has(id))).toBe(false);
    expect(layout.infrastructure.map((s) => s.lotId)).toEqual(grid.lots.filter((l) => l.kind !== "buildable").map((l) => l.id));
    expect(layout.infrastructure.map((s) => s.kind)).toContain("power_station");
  });

  it("the default free lot is game logic's auto-pick (first free in auto-pick order)", () => {
    const layout = layoutDistrict(district, []);
    expect(layout.available?.lotId).toBe(buildable[0]!.id);
    expect(layout.freeLots.map((l) => l.lotId)).toEqual(buildable.map((l) => l.id));
    const withFirst = layoutDistrict(district, [dc("a", "garage", 1, buildable[0]!.id)]);
    expect(withFirst.available?.lotId).toBe(buildable[1]!.id);
  });

  it("positions depend only on lotId, not on input order or on the other datacenters", () => {
    const a = layoutDistrict(district, many);
    const b = layoutDistrict(district, [...many].reverse());
    const c = layoutDistrict(district, many.slice(0, 2));
    const snap = (l: ReturnType<typeof layoutDistrict>) => l.lots.map((x) => [x.datacenterId, x.lotId, x.rect.minX, x.rect.minZ, x.origin.x, x.origin.z]);
    expect(snap(b)).toEqual(snap(a));
    expect(snap(c)).toEqual(snap(a).slice(0, 2));
  });

  it("skips a datacenter whose lot is unknown, is infrastructure, or already taken (never overflows)", () => {
    const power = grid.lots.find((l) => l.kind === "power_station")!;
    const layout = layoutDistrict(district, [dc("a", "garage", 1, "nowhere:0:0"), dc("b", "garage", 2, power.id), dc("c", "garage", 3, buildable[0]!.id), dc("d", "garage", 4, buildable[0]!.id)]);
    expect(layout.lots.map((l) => l.datacenterId)).toEqual(["c"]);
  });

  it("orders by build tick then numerically by id", () => {
    const ordered = orderDatacenters([dc("dc-10", "garage", 3, "x"), dc("dc-2", "garage", 3, "x"), dc("dc-1", "garage", 9, "x")]).map((d) => d.id);
    expect(ordered).toEqual(["dc-2", "dc-10", "dc-1"]);
  });

  it("every region maps lots 1:1 and a lot lookup finds the datacenter at a point", () => {
    for (const id of Object.keys(REGION_CATALOG)) {
      const g = regionGridFor(7, id);
      const d = generateDistrict(7, id, g);
      const target = regionLotAutoPickOrder({ ...g, lots: [...g.lots] })[3]!;
      const layout = layoutDistrict(d, [dc("x", "warehouse", 1, target.id)]);
      const lot = layout.lots[0]!;
      expect(lotAtPoint(layout, (lot.rect.minX + lot.rect.maxX) / 2, (lot.rect.minZ + lot.rect.maxZ) / 2)?.datacenterId).toBe("x");
      expect(lotAtPoint(layout, lot.rect.minX - 100, lot.rect.minZ - 100)).toBeUndefined();
    }
  });

  it("picks a datacenter, a free lot (with its lot id) or an infrastructure lot along a ray", () => {
    const target = buildable[5]!;
    const layout = layoutDistrict(district, [dc("x", "garage", 1, target.id)]);
    const lot = layout.lots[0]!;
    const downAt = (x: number, z: number) => new Ray(new Vector3(x, 50, z), new Vector3(0, -1, 0));
    expect(pickDistrict(downAt(lot.origin.x, lot.origin.z), layout)).toMatchObject({ kind: "datacenter", datacenterId: "x" });
    for (const free of [layout.freeLots[0]!, layout.freeLots[layout.freeLots.length - 1]!]) {
      expect(pickDistrict(downAt(free.center.x, free.center.z), layout)).toMatchObject({ kind: "freeLot", lotId: free.lotId });
    }
    for (const site of layout.infrastructure) {
      expect(pickDistrict(downAt(site.center.x, site.center.z), layout)).toMatchObject({ kind: "infrastructure", lotId: site.lotId, infrastructureKind: site.kind });
    }
    expect(pickDistrict(downAt(layout.extent.maxX + 500, 0), layout)).toBeNull();
    // The road between two lots is not a pick target.
    const a = layout.freeLots[0]!;
    expect(pickDistrict(downAt(a.rect.maxX + DISTRICT_TILE / 2, a.center.z), layout)).toBeNull();
  });
});
