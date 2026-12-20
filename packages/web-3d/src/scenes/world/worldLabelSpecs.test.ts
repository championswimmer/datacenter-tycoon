import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../../model/renderModel";
import { buildDatacenter, createTestGame } from "../../testing/gameStates";
import { overlayModeInfo } from "./overlayModes";
import { worldRegionLabelSpecs } from "./worldLabelSpecs";

const anchor = (id: string) => (id === "nowhere" ? null : { x: 1, y: 2, z: 3 });
const base = { overlay: "none" as const, highlightedRegionIds: null, selectedRegionId: null };

describe("world region labels (#125, #145)", () => {
  const state = buildDatacenter(createTestGame(), "dc-1", "garage", "me_central" as never);
  const model = projectRenderModel(state);

  it("makes one region label per region with code, city and owned datacenter count", () => {
    const specs = worldRegionLabelSpecs(model, anchor, base);
    expect(specs).toHaveLength(8);
    expect(specs.every((s) => s.kind === "region" && s.x === 1 && s.y === 2)).toBe(true);
    expect(specs.find((s) => s.id === "region:me_central")!.text).toBe("DXB · Dubai · 1 DC");
    expect(specs.find((s) => s.id === "region:us_east")!.text).toBe("IAD · Ashburn");
  });

  it("appends the active overlay value, formatted like the RegionTable", () => {
    const info = overlayModeInfo("powerCost")!;
    const dubai = model.regions.get("me_central" as never)!;
    const spec = worldRegionLabelSpecs(model, anchor, { ...base, overlay: "powerCost" }).find((s) => s.id === "region:me_central")!;
    expect(spec.text).toContain(info.format(dubai.powerCostPerKwh));
  });

  it("ticks hinted regions and raises selected / hinted priorities", () => {
    const specs = worldRegionLabelSpecs(model, anchor, { ...base, highlightedRegionIds: ["eu_west"], selectedRegionId: "us_east" });
    expect(specs.find((s) => s.id === "region:eu_west")!.text.startsWith("✓ ")).toBe(true);
    const prio = (id: string) => specs.find((s) => s.id === id)!.priority!;
    expect(prio("region:us_east")).toBeGreaterThan(prio("region:eu_west"));
    expect(prio("region:eu_west")).toBeGreaterThan(prio("region:ap_northeast"));
  });

  it("opts every label into collision avoidance with a compact form that drops the city name but keeps the rest", () => {
    const info = overlayModeInfo("powerCost")!;
    const specs = worldRegionLabelSpecs(model, anchor, { ...base, overlay: "powerCost", highlightedRegionIds: ["me_central"] });
    expect(specs.every((s) => s.avoidOverlap === true && typeof s.compactText === "string")).toBe(true);
    const dubai = specs.find((s) => s.id === "region:me_central")!;
    expect(dubai.compactText).toBe(`✓ DXB · 1 DC · ${info.format(info.value(model.regions.get("me_central" as never)!))}`);
    expect(specs.find((s) => s.id === "region:eu_west")!.compactText).toMatch(/^DUB( · |$)/);
    expect(dubai.text.length).toBeGreaterThan(dubai.compactText!.length);
  });

  it("skips regions the scene has no site for", () => {
    expect(worldRegionLabelSpecs(model, () => null, base)).toHaveLength(0);
  });
});
