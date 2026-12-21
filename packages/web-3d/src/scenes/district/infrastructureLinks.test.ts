import { describe, expect, it } from "vitest";
import { regionGridFor } from "../../testing/gameStates";
import { DISTRICT_TILE, generateDistrict, isRoad, tileCenterX, tileCenterZ } from "./districtGenerator";
import { layoutDistrict, type DatacenterLotInput, type DistrictLayout } from "./districtLayout";
import { infrastructureAnchors } from "./infraProps";
import {
  FIBER_OFFSET,
  POWER_OFFSET,
  planInfrastructureLinks,
  powerNetworkPolylines,
  type LinkBuilding,
} from "./infrastructureLinks";
import { CATALOG_GRID, attachmentParamsFor, yardContentsFor } from "./lotModel";
import { findRoadPath, lotRoadCell } from "./roadRouting";

const grid = regionGridFor(99, "us_west");
const district = generateDistrict(99, "us_west", grid);
/** Free buildable lots in the order the tests fill them (game logic's auto-pick order, via the layout's free list). */
const FREE = layoutDistrict(district, []).freeLots.map((l) => l.lotId);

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
  const inputs: DatacenterLotInput[] = buildings.map((b, i) => ({ id: String(b.datacenterId), specId: String(b.specId), builtAtTick: i, lotId: FREE[i]!, grid: b.grid }));
  const layout = layoutDistrict(district, inputs);
  return { layout, map: new Map(buildings.map((b) => [String(b.datacenterId), b])) };
}

/** The network switch lot whose road gate is closest (in road cells) to the datacenter's lot: what the hub link must pick. */
function nearestSwitch(layout: DistrictLayout, dcId: string): string {
  const lot = layout.lotByDatacenter.get(dcId)!;
  const site = district.lots.find((l) => l.id === lot.lotId)!;
  const from = lotRoadCell(district, site, lot.frontage.x);
  let best = { id: "", length: Infinity };
  for (const sw of layout.infrastructure.filter((s) => s.kind === "network_switch")) {
    const swSite = district.lots.find((l) => l.id === sw.lotId)!;
    const feed = infrastructureAnchors(swSite, district.seed).feed;
    const path = findRoadPath(district, from, lotRoadCell(district, swSite, feed.x));
    if (path && path.length < best.length) best = { id: sw.lotId, length: path.length };
  }
  return best.id;
}

describe("road routing", () => {
  const site = district.lots[0]!;
  const other = district.lots[district.lots.length - 1]!;
  const a = lotRoadCell(district, site, site.center.x);
  const b = lotRoadCell(district, other, other.center.x);

  it("finds connected road paths of adjacent road cells along the grid lines", () => {
    const path = findRoadPath(district, a, b)!;
    expect(path[0]).toEqual(a);
    expect(path[path.length - 1]).toEqual(b);
    path.forEach((c, i) => {
      expect(isRoad(district, c.col, c.row)).toBe(true);
      if (i > 0) expect(Math.abs(c.col - path[i - 1]!.col) + Math.abs(c.row - path[i - 1]!.row)).toBe(1);
    });
  });

  it("the road cell of a lot is south of it, inside the lot's columns", () => {
    for (const lot of district.lots) {
      const cell = lotRoadCell(district, lot, lot.center.x + 1000);
      expect(cell.row).toBe(lot.rect.row + lot.rect.h);
      expect(cell.col).toBeGreaterThanOrEqual(lot.rect.col);
      expect(cell.col).toBeLessThan(lot.rect.col + lot.rect.w);
      expect(isRoad(district, cell.col, cell.row)).toBe(true);
    }
  });

  it("returns null for non-road endpoints", () => {
    expect(findRoadPath(district, { col: site.rect.col, row: site.rect.row }, b)).toBeNull();
  });
});

describe("the regional grid", () => {
  it("runs a trunk line from the power station to every substation lot, whatever is built", () => {
    const { layout, map } = setup([]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    const substations = grid.lots.filter((l) => l.kind === "substation").map((l) => l.id);
    const station = grid.lots.find((l) => l.kind === "power_station")!.id;
    expect(links.powerTrunks.map((t) => t.toLotId)).toEqual(substations);
    expect(links.powerTrunks.every((t) => t.fromLotId === station)).toBe(true);
    for (const t of links.powerTrunks) {
      const sub = district.lots.find((l) => l.id === t.toLotId)!;
      const st = district.lots.find((l) => l.id === t.fromLotId)!;
      expect(t.path[0]).toEqual(infrastructureAnchors(st, district.seed).feed);
      expect(t.path[t.path.length - 1]).toEqual(infrastructureAnchors(sub, district.seed).feed);
    }
  });
});

describe("power feeds follow grid import", () => {
  it("feeds exactly the datacenters that import grid power, from a substation lot to the lot", () => {
    const { layout, map } = setup([building("a", "garage"), building("b", "warehouse", { gridImportKw: 0 }), building("c", "hyperscale", { gridImportKw: 3000 })]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    expect(links.powerFeeds.map((f) => f.datacenterId)).toEqual(["a", "c"]);
    const substations = new Set(grid.lots.filter((l) => l.kind === "substation").map((l) => l.id));
    for (const feed of links.powerFeeds) {
      expect(substations.has(feed.sourceLotId)).toBe(true);
      const source = district.lots.find((l) => l.id === feed.sourceLotId)!;
      expect(feed.path[0]).toEqual(infrastructureAnchors(source, district.seed).feed);
      const lot = layout.lotByDatacenter.get(feed.datacenterId)!;
      const end = feed.path[feed.path.length - 1]!;
      expect(end.x).toBeGreaterThan(lot.rect.minX);
      expect(end.x).toBeLessThan(lot.rect.maxX);
      expect(end.z).toBeGreaterThan(lot.rect.minZ);
      expect(end.z).toBeLessThan(lot.rect.maxZ);
      feed.cells.forEach((c) => expect(isRoad(district, c.col, c.row)).toBe(true));
    }
  });

  it("shares stretches of road between feeds and trunks (the network is built once per road edge)", () => {
    const { layout, map } = setup([building("a", "garage"), building("b", "garage"), building("c", "garage")]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    const lines = [...links.powerTrunks, ...links.powerFeeds];
    const unique = new Set<string>();
    for (const f of lines) {
      for (let i = 1; i < f.cells.length; i += 1) {
        const a = f.cells[i - 1]!;
        const b = f.cells[i]!;
        unique.add([`${a.col},${a.row}`, `${b.col},${b.row}`].sort().join("|"));
      }
    }
    const polylines = powerNetworkPolylines(district, lines);
    const tailSegments = lines.reduce((n, f) => n + f.tails.reduce((m, t) => m + Math.max(0, t.length - 1), 0), 0);
    const segments = polylines.reduce((n, line) => n + Math.max(0, line.length - 1), 0);
    expect(segments - tailSegments).toBe(unique.size);
    const total = lines.reduce((n, f) => n + f.cells.length - 1, 0);
    expect(unique.size).toBeLessThan(total);
  });

  it("returns only the regional grid for an empty region", () => {
    const { layout, map } = setup([]);
    const links = planInfrastructureLinks(district, layout, map, { active: false, memberDcIds: [] });
    expect(links.powerFeeds).toEqual([]);
    expect(links.fiberLinks).toEqual([]);
    expect(links.onsite).toEqual([]);
    expect(links.powerTrunks.length).toBeGreaterThan(0);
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
      ["hub", "a", nearestSwitch(layout, "a")],
    ]);
    for (const l of links.fiberLinks) expect(l.from).not.toBe("d");
    const hubLink = links.fiberLinks[2]!;
    const end = hubLink.path[hubLink.path.length - 1]!;
    const feed = infrastructureAnchors(district.lots.find((l) => l.id === hubLink.to)!, district.seed).feed;
    expect(end).toEqual(feed);
    expect(district.lots.find((l) => l.id === hubLink.to)!.kind).toBe("network_switch");
  });

  it("a single member only reaches a network switch", () => {
    const { layout, map } = setup(all);
    const links = planInfrastructureLinks(district, layout, map, { active: true, memberDcIds: ["b"] as never });
    expect(links.fiberLinks.map((l) => l.kind)).toEqual(["hub"]);
  });

  it("keeps kerb offsets inside the road tile", () => {
    expect(Math.abs(POWER_OFFSET.x)).toBeLessThan(DISTRICT_TILE / 2);
    expect(Math.abs(FIBER_OFFSET.z)).toBeLessThan(DISTRICT_TILE / 2);
  });
});
