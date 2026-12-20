import { Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { DISTRICT_TILE, LOT_CLASSES, LOT_TILES, generateDistrict, rectToWorld } from "./districtGenerator";
import { lotAtPoint, layoutDistrict, orderDatacenters, pickDistrict, type DatacenterLotInput, type DistrictLot, type DistrictLayout } from "./districtLayout";
import { CATALOG_GRID, maxLotExtents } from "./lotModel";

const SPECS: Record<string, DatacenterLotInput["grid"]> = { garage: CATALOG_GRID.garage, warehouse: CATALOG_GRID.warehouse, hyperscale: CATALOG_GRID.hyperscale };
const dc = (id: string, specId: string, builtAtTick: number): DatacenterLotInput => ({ id, specId, builtAtTick, grid: SPECS[specId]! });

function overlaps(a: DistrictLot["rect"], b: DistrictLot["rect"]): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
}

describe("lot sizing", () => {
  it.each(LOT_CLASSES)("a %s lot (in tiles) holds the shell and its maximum upgrade attachments", (style) => {
    const e = maxLotExtents(style);
    expect(e.maxX - e.minX).toBeLessThanOrEqual(LOT_TILES[style].w * DISTRICT_TILE);
    expect(e.maxZ - e.minZ).toBeLessThanOrEqual(LOT_TILES[style].h * DISTRICT_TILE);
  });
});

describe("layoutDistrict", () => {
  const district = generateDistrict(2024, "eu_west");
  const many = [
    ...Array.from({ length: 9 }, (_, i) => dc(`dc-${i + 1}`, i % 3 === 0 ? "hyperscale" : i % 3 === 1 ? "warehouse" : "garage", i)),
    ...Array.from({ length: 12 }, (_, i) => dc(`dc-${i + 10}`, "garage", 20 + i)),
  ];

  it("never overlaps lots, including overflow lots, and keeps every lot clear of the roads/other lots", () => {
    const layout = layoutDistrict(district, many);
    expect(layout.lots).toHaveLength(many.length);
    for (let i = 0; i < layout.lots.length; i += 1) {
      for (let j = i + 1; j < layout.lots.length; j += 1) expect(overlaps(layout.lots[i]!.rect, layout.lots[j]!.rect)).toBe(false);
    }
    expect(layout.lots.some((l) => l.slotIndex === null)).toBe(true);
    for (const l of layout.lots) expect(overlaps(l.rect, layout.available.rect)).toBe(false);
  });

  it("slot lots lie inside the campus zone", () => {
    const layout = layoutDistrict(district, many);
    const zone = rectToWorld(district, district.campusZone);
    for (const l of layout.lots.filter((x) => x.slotIndex !== null)) {
      expect(l.rect.minX).toBeGreaterThanOrEqual(zone.minX);
      expect(l.rect.maxX).toBeLessThanOrEqual(zone.maxX);
      expect(l.rect.minZ).toBeGreaterThanOrEqual(zone.minZ);
      expect(l.rect.maxZ).toBeLessThanOrEqual(zone.maxZ);
    }
  });

  it("positions are stable across reloads (same input order or shuffled input) and when a datacenter is added", () => {
    const a = layoutDistrict(district, many);
    const b = layoutDistrict(district, [...many].reverse());
    const c = layoutDistrict(generateDistrict(2024, "eu_west"), many.slice(0, 5));
    const snap = (l: DistrictLayout) => l.lots.map((x) => [x.datacenterId, x.slotIndex, x.rect.minX, x.rect.minZ, x.origin.x, x.origin.z]);
    expect(snap(b)).toEqual(snap(a));
    expect(snap(c)).toEqual(snap(a).slice(0, 5));
  });

  it("orders by build tick then numerically by id", () => {
    const ordered = orderDatacenters([dc("dc-10", "garage", 3), dc("dc-2", "garage", 3), dc("dc-1", "garage", 9)]).map((d) => d.id);
    expect(ordered).toEqual(["dc-2", "dc-10", "dc-1"]);
  });

  it("gives each size class its own slot class and falls back to larger slots", () => {
    const layout = layoutDistrict(district, [dc("a", "hyperscale", 1), dc("b", "garage", 2)]);
    expect(layout.lotByDatacenter.get("a")!.slotIndex).not.toBeNull();
    expect(district.slots[layout.lotByDatacenter.get("a")!.slotIndex!]!.lotClass).toBe("hyperscale");
    expect(district.slots[layout.lotByDatacenter.get("b")!.slotIndex!]!.lotClass).toBe("garage");
    const hyperscaleSlots = district.slots.filter((s) => s.lotClass === "hyperscale").length;
    const garageOverflow = layoutDistrict(district, Array.from({ length: district.slots.filter((s) => s.lotClass === "garage").length + 1 }, (_, i) => dc(`g${i}`, "garage", i)));
    const last = garageOverflow.lots[garageOverflow.lots.length - 1]!;
    expect(district.slots[last.slotIndex!]!.lotClass).toBe("warehouse");
    expect(hyperscaleSlots).toBeGreaterThan(0);
  });

  it("every region gets its own campus and a lot lookup finds the datacenter at a point", () => {
    for (const id of Object.keys(REGION_CATALOG)) {
      const d = generateDistrict(7, id);
      const layout = layoutDistrict(d, [dc("x", "warehouse", 1)]);
      const lot = layout.lots[0]!;
      expect(lotAtPoint(layout, (lot.rect.minX + lot.rect.maxX) / 2, (lot.rect.minZ + lot.rect.maxZ) / 2)?.datacenterId).toBe("x");
      expect(lotAtPoint(layout, lot.rect.minX - 100, lot.rect.minZ - 100)).toBeUndefined();
    }
  });

  it("picks the datacenter or the available-lot marker along a ray", () => {
    const layout = layoutDistrict(district, [dc("x", "garage", 1)]);
    const lot = layout.lots[0]!;
    const downAt = (x: number, z: number) => new Ray(new Vector3(x, 50, z), new Vector3(0, -1, 0));
    const c = { x: lot.origin.x, z: lot.origin.z };
    expect(pickDistrict(downAt(c.x, c.z), layout)).toMatchObject({ kind: "datacenter", datacenterId: "x" });
    expect(pickDistrict(downAt(layout.available.center.x, layout.available.center.z), layout)).toMatchObject({ kind: "available" });
    expect(pickDistrict(downAt(layout.extent.maxX + 500, 0), layout)).toBeNull();
  });
});
