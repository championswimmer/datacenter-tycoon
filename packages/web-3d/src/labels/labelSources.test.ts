import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../model/renderModel";
import { HALL_DC, createHallState } from "../scenes/hall/hallTestFixture";
import { generateDistrict } from "../scenes/district/districtGenerator";
import { layoutDistrict } from "../scenes/district/districtLayout";
import { DISTRICT_COMPACT_BELOW_SCALE, compactDatacenterName, districtLabels, hallLabels, infrastructureLabel, regionLabels } from "./labelSources";

describe("label sources (#145)", () => {
  it("hall: one label per repairing rack with its progress, plus a breach banner", () => {
    const state = createHallState({ racks: 10, repairing: [1, 4] });
    const model = projectRenderModel(state);
    const dc = model.datacenters.get(HALL_DC)!;
    const racks = model.racksByDatacenter.get(HALL_DC)!;
    const labels = hallLabels(dc, racks, false);
    expect(labels).toHaveLength(2);
    expect(labels.every((l) => l.kind === "alert" && l.tone === "warn" && /🔧 \d+%/.test(l.text))).toBe(true);
    expect(hallLabels(dc, racks, true)[0]).toMatchObject({ tone: "danger", priority: 100 });
    expect(hallLabels(dc, [], false)).toEqual([]);
  });

  it("district: a name per campus, repairing and breach alerts stacked above it", () => {
    const state = createHallState({ racks: 8, repairing: [0] });
    const model = projectRenderModel(state);
    const dc = model.datacenters.get(HALL_DC)!;
    const district = generateDistrict(model.seed, String(dc.regionId), model.regions.get(dc.regionId)!.grid);
    const layout = layoutDistrict(district, [{ id: String(dc.id), specId: String(dc.specId), builtAtTick: dc.builtAtTick, lotId: dc.lotId, grid: dc.grid }]);
    const labels = districtLabels(layout, model, new Set([String(dc.id)]));
    expect(labels.map((l) => l.id)).toEqual([`dc:${dc.id}`, `breach:${dc.id}`, `repair:${dc.id}`]);
    expect(labels[0]!.text).toBe(dc.name);
    expect(new Set(labels.map((l) => l.y)).size).toBe(3);
  });

  it("district: every label takes part in collision avoidance with a short form, alerts outranking names", () => {
    const state = createHallState({ racks: 8, repairing: [0, 1] });
    const model = projectRenderModel(state);
    const dc = model.datacenters.get(HALL_DC)!;
    const district = generateDistrict(model.seed, String(dc.regionId), model.regions.get(dc.regionId)!.grid);
    const layout = layoutDistrict(district, [{ id: String(dc.id), specId: String(dc.specId), builtAtTick: dc.builtAtTick, lotId: dc.lotId, grid: dc.grid }]);
    const labels = districtLabels(layout, model, new Set([String(dc.id)]));
    expect(labels.every((l) => l.avoidOverlap === true)).toBe(true);
    const [name, breach, repair] = labels;
    expect(breach).toMatchObject({ text: "⚠ Contract breach", compactText: "⚠ Breach", compactBelowScale: DISTRICT_COMPACT_BELOW_SCALE });
    expect(repair).toMatchObject({ text: "🔧 2 repairing", compactText: "🔧 2" });
    expect(Math.min(breach!.priority!, repair!.priority!)).toBeGreaterThan(name!.priority!);
    const site = layout.infrastructure[0]!;
    expect(infrastructureLabel(layout, site.lotId)!.avoidOverlap).toBe(true);
  });

  it("compactDatacenterName drops the generic tail, else truncates, else offers nothing", () => {
    expect(compactDatacenterName("Warehouse Datacenter")).toBe("Warehouse");
    expect(compactDatacenterName("Hyperscale Campus")).toBe("Hyperscale");
    expect(compactDatacenterName("Frankfurt Data Center")).toBe("Frankfurt");
    expect(compactDatacenterName("Datacenter")).toBe(undefined);
    expect(compactDatacenterName("Northern Virginia Edge Node 7")).toBe("Northern Vi…");
    expect(compactDatacenterName("Garage")).toBe(undefined);
  });

  it("district: an infrastructure lot is named only while it is the hovered lot", () => {
    const model = projectRenderModel(createHallState({ racks: 1 }));
    const dc = model.datacenters.get(HALL_DC)!;
    const district = generateDistrict(model.seed, String(dc.regionId), model.regions.get(dc.regionId)!.grid);
    const layout = layoutDistrict(district, [{ id: String(dc.id), specId: String(dc.specId), builtAtTick: dc.builtAtTick, lotId: dc.lotId, grid: dc.grid }]);
    const site = layout.infrastructure.find((s) => s.kind === "power_station")!;
    expect(districtLabels(layout, model, new Set()).some((l) => l.id.startsWith("infra:"))).toBe(false);
    const hovered = districtLabels(layout, model, new Set(), site.lotId);
    expect(hovered[0]).toMatchObject({ id: `infra:${site.lotId}`, text: "Power station", kind: "region" });
    expect(districtLabels(layout, model, new Set(), "no-such-lot").some((l) => l.id.startsWith("infra:"))).toBe(false);
    for (const s of layout.infrastructure) expect(infrastructureLabel(layout, s.lotId)!.text.length).toBeGreaterThan(3);
  });

  it("world: region labels come from a position callback so the world scene owns the geography", () => {
    const model = projectRenderModel(createHallState({ racks: 1 }));
    const labels = regionLabels(model.regions.values(), (region) => (region.id === [...model.regions.keys()][0] ? { x: 1, y: 2, z: 3 } : null));
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ kind: "region", x: 1, y: 2, z: 3 });
  });
});
