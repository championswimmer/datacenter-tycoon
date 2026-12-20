import { describe, expect, it } from "vitest";
import { DISTRICT_TILE, generateDistrict, isRoad, tileCenterX, tileCenterZ } from "./districtGenerator";
import { layoutDistrict, type DatacenterLotInput } from "./districtLayout";
import {
  FIBER_OFFSET,
  POWER_OFFSET,
  planInfrastructureLinks,
  powerNetworkPolylines,
  type LinkBuilding,
} from "./infrastructureLinks";
import { CATALOG_GRID, attachmentParamsFor, yardContentsFor } from "./lotModel";
import { findRoadPath } from "./roadRouting";

const district = generateDistrict(99, "us_west");

function building(id: string, style: "garage" | "warehouse" | "hyperscale", over: Partial<LinkBuilding> = {}): LinkBuilding {
  return {
    datacenterId: id as never,
    specId: style as never,
    grid: { ...CATALOG_GRID[style], totalSlots: CATALOG_GRID[style].rows * CATALOG_GRID[style].positionsPerRow },
    coolingType: "air",
    onsiteGenerationKw: 0,
    gridImportKw: 300,
    networkType: "cat6",
    ...over,
  };
}

function setup(buildings: LinkBuilding[]) {
  const inputs: DatacenterLotInput[] = buildings.map((b, i) => ({ id: String(b.datacenterId), specId: String(b.specId), builtAtTick: i, grid: b.grid }));
  const layout = layoutDistrict(district, inputs);
  return { layout, map: new Map(buildings.map((b) => [String(b.datacenterId), b])) };
}

describe("road routing", () => {
  it("finds connected road paths of adjacent road cells", () => {
    const path = findRoadPath(district, district.powerPlant.entry, district.slots[0]!.frontage)!;
    expect(path[0]).toEqual(district.powerPlant.entry);
    expect(path[path.length - 1]).toEqual(district.slots[0]!.frontage);
    path.forEach((c, i) => {
      expect(isRoad(district, c.col, c.row)).toBe(true);
      if (i > 0) expect(Math.abs(c.col - path[i - 1]!.col) + Math.abs(c.row - path[i - 1]!.row)).toBe(1);
    });
  });

  it("returns null for non-road endpoints", () => {
    expect(findRoadPath(district, { col: district.campusZone.col, row: district.campusZone.row }, district.powerPlant.entry)).toBeNull();
  });
});

describe("power feeds follow grid import", () => {
  it("feeds exactly the datacenters that import grid power, from the plant to the lot", () => {
    const { layout, map } = setup([building("a", "garage"), building("b", "warehouse", { gridImportKw: 0 }), building("c", "hyperscale", { gridImportKw: 3000 })]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    expect(links.powerFeeds.map((f) => f.datacenterId)).toEqual(["a", "c"]);
    const entry = district.powerPlant.entry;
    for (const feed of links.powerFeeds) {
      expect(feed.path[0]).toEqual({ x: tileCenterX(district, entry.col) + POWER_OFFSET.x, z: tileCenterZ(district, entry.row) + POWER_OFFSET.z });
      const lot = layout.lotByDatacenter.get(feed.datacenterId)!;
      const end = feed.path[feed.path.length - 1]!;
      expect(end.x).toBeGreaterThan(lot.rect.minX);
      expect(end.x).toBeLessThan(lot.rect.maxX);
      expect(end.z).toBeGreaterThan(lot.rect.minZ);
      expect(end.z).toBeLessThan(lot.rect.maxZ);
    }
  });

  it("shares stretches of road between feeds (the network is built once per road edge)", () => {
    const { layout, map } = setup([building("a", "garage"), building("b", "garage"), building("c", "garage")]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    const unique = new Set<string>();
    for (const f of links.powerFeeds) {
      for (let i = 1; i < f.cells.length; i += 1) {
        const a = f.cells[i - 1]!;
        const b = f.cells[i]!;
        unique.add([`${a.col},${a.row}`, `${b.col},${b.row}`].sort().join("|"));
      }
    }
    const lines = powerNetworkPolylines(district, links.powerFeeds);
    const roadSegments = lines.reduce((n, line) => n + Math.max(0, line.length - 1), 0) - links.powerFeeds.reduce((n, f) => n + (f.path.length - f.cells.length), 0);
    expect(roadSegments).toBe(unique.size);
    const total = links.powerFeeds.reduce((n, f) => n + f.cells.length - 1, 0);
    expect(unique.size).toBeLessThan(total);
  });

  it("returns no links for an empty region", () => {
    const { layout, map } = setup([]);
    expect(planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] })).toEqual({ powerFeeds: [], fiberLinks: [], onsite: [] });
  });
});

describe("on-site generation follows the effective capacity", () => {
  it("shows generator sets and solar tables iff on-site generation is above zero", () => {
    const none = yardContentsFor(building("a", "warehouse"), "warehouse");
    expect(none.generators).toBe(0);
    expect(none.solarTables).toBe(0);
    const some = yardContentsFor(building("a", "warehouse", { onsiteGenerationKw: 160 }), "warehouse");
    expect(some.generators).toBe(4);
    expect(some.solarTables).toBe(10); // 80 kW of panels / 8 kW per table
    const hyper = yardContentsFor(building("h", "hyperscale", { onsiteGenerationKw: 1600 }), "hyperscale");
    expect(hyper.solarTables).toBe(50); // visual cap: 400 kW
    expect(attachmentParamsFor(building("h", "hyperscale", { onsiteGenerationKw: 1600 }), "hyperscale").onsiteGenerationKw).toBe(1600);
  });

  it("maps cooling type and network type through unchanged", () => {
    expect(yardContentsFor(building("a", "garage", { coolingType: "hybrid" }), "garage")).toMatchObject({ coolingTowers: 1, dryCoolers: 2, chillers: 0 });
    expect(yardContentsFor(building("a", "warehouse", { coolingType: "liquid", networkType: "fiber" }), "warehouse")).toMatchObject({ coolingTowers: 2, chillers: 1, fiberHut: true });
    expect(yardContentsFor(building("a", "garage"), "garage").fiberHut).toBe(false);
  });

  it("reports one yard per datacenter in the links plan", () => {
    const { layout, map } = setup([building("a", "garage", { onsiteGenerationKw: 25 }), building("b", "garage")]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    expect(links.onsite.map((o) => [o.datacenterId, o.yard.generators])).toEqual([["a", 1], ["b", 0]]);
  });
});

describe("fibre follows the region fabric", () => {
  const fiber = { networkType: "fiber" as const };
  const all = [building("a", "hyperscale", fiber), building("b", "hyperscale", fiber), building("c", "hyperscale", fiber), building("d", "garage")];

  it("draws nothing while the fabric is inactive", () => {
    const { layout, map } = setup(all);
    expect(planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: ["a", "b"] as never }).fiberLinks).toEqual([]);
  });

  it("links consecutive fabric members in build order, plus the first member to the fibre hub, never non-members", () => {
    const { layout, map } = setup(all);
    const links = planInfrastructureLinks(district, layout, map, { active: true, memberDcIds: ["c", "a", "b"] as never });
    expect(links.fiberLinks.map((l) => [l.kind, l.from, l.to])).toEqual([
      ["datacenter", "a", "b"],
      ["datacenter", "b", "c"],
      ["hub", "a", "hub"],
    ]);
    for (const l of links.fiberLinks) expect(l.from).not.toBe("d");
    const hubLink = links.fiberLinks[2]!;
    const end = hubLink.path[hubLink.path.length - 1]!;
    expect(end).toEqual({ x: tileCenterX(district, district.fiberHub.entry.col) + FIBER_OFFSET.x, z: tileCenterZ(district, district.fiberHub.entry.row) + FIBER_OFFSET.z });
  });

  it("a single member only reaches the hub", () => {
    const { layout, map } = setup(all);
    const links = planInfrastructureLinks(district, layout, map, { active: true, memberDcIds: ["b"] as never });
    expect(links.fiberLinks.map((l) => l.kind)).toEqual(["hub"]);
  });

  it("keeps kerb offsets inside the road tile", () => {
    expect(Math.abs(POWER_OFFSET.x)).toBeLessThan(DISTRICT_TILE / 2);
    expect(Math.abs(FIBER_OFFSET.z)).toBeLessThan(DISTRICT_TILE / 2);
  });
});
