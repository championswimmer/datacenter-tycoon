import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../../model/renderModel";
import { buildDatacenter, createTestGame } from "../../testing/gameStates";
import { OVERLAY_MODES, overlayModeInfo } from "./overlayModes";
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

describe("world region metric bars (#180)", () => {
  const state = buildDatacenter(createTestGame(), "dc-1", "garage", "me_central" as never);
  const model = projectRenderModel(state);

  it("adds no bars unless asked", () => {
    expect(worldRegionLabelSpecs(model, anchor, base).every((s) => s.bars === undefined)).toBe(true);
  });

  it("emits one bar row per overlay metric for every region, from the same numbers as the overlays", () => {
    const specs = worldRegionLabelSpecs(model, anchor, base, { showBars: true });
    for (const spec of specs) {
      expect(spec.bars!.map((b) => b.id)).toEqual(OVERLAY_MODES.map((m) => m.id));
      expect(spec.bars!.every((b) => b.length > 0 && b.length <= 1 && b.title.length > 0 && b.short.length > 0)).toBe(true);
    }
    const dubai = specs.find((s) => s.id === "region:me_central")!;
    const info = overlayModeInfo("taxRate")!;
    expect(dubai.bars!.find((b) => b.id === "taxRate")!.title).toBe(`${info.label}: ${info.format(info.value(model.regions.get("me_central" as never)!))}`);
  });

  it("emphasises only the row of the active overlay, and none with the overlay off", () => {
    const emphasised = (overlay: "none" | "powerCost" | "staffRemaining") =>
      worldRegionLabelSpecs(model, anchor, { ...base, overlay }, { showBars: true })[0]!.bars!.filter((b) => b.emphasis).map((b) => b.id);
    expect(emphasised("none")).toEqual([]);
    expect(emphasised("powerCost")).toEqual(["powerCost"]);
    expect(emphasised("staffRemaining")).toEqual(["staffRemaining"]);
  });

  it("follows live changes: building a datacenter uses power and staff, which shortens the remaining bars", () => {
    const empty = projectRenderModel(createTestGame());
    const bars = (m: typeof model, id: string) => worldRegionLabelSpecs(m, anchor, base, { showBars: true }).find((s) => s.id === id)!.bars!;
    const before = bars(empty, "region:me_central").find((b) => b.id === "powerRemaining")!;
    const after = bars(model, "region:me_central").find((b) => b.id === "powerRemaining")!;
    expect(after.title).not.toBe(before.title);
    expect(after.length).toBeLessThanOrEqual(before.length);
  });
});
