import { Group } from "three";
import { describe, expect, it } from "vitest";
import { HighlightRenderer, frameGeometry } from "./highlights";
import { planHighlights, type HighlightContext } from "./highlightPlan";
import { INITIAL_INTERACTION, type InteractionState } from "./interactionStore";

const rack = { id: "r1", specId: "C1", kind: "compute", tier: 1, slot: { row: 1, position: 2 } };
const hall: HighlightContext = { hall: { datacenterId: "dc-1", grid: { rows: 4, positionsPerRow: 6 }, rackById: (id) => (id === "r1" ? rack : undefined) } };
const state = (patch: Partial<InteractionState>): InteractionState => ({ ...INITIAL_INTERACTION, ...patch });

describe("highlight plan", () => {
  it("frames the hovered rack and the selected rack, but never hovers the selection twice", () => {
    const hovered = planHighlights(state({ hover: { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 } }), hall);
    expect(hovered.frames.map((f) => f.role)).toEqual(["hover"]);
    const selected = planHighlights(
      state({
        hover: { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 },
        selection: { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 },
      }),
      hall,
    );
    expect(selected.frames.map((f) => f.role)).toEqual(["selection"]);
    expect(selected.frames[0]!.h).toBeGreaterThan(1);
  });

  it("shows a ghost rack tinted by legality at the placement slot", () => {
    const legal = planHighlights(state({ placement: { datacenterId: "dc-1", row: 0, position: 3, previewSpecId: "C3", previewLegal: true } }), hall);
    expect(legal.ghost).toMatchObject({ specId: "C3", heightU: 48, legal: true });
    expect(legal.frames[0]!.role).toBe("legal");
    const illegal = planHighlights(state({ placement: { datacenterId: "dc-1", row: 0, position: 3, previewSpecId: "C3", previewLegal: false } }), hall);
    expect(illegal.ghost?.legal).toBe(false);
    expect(illegal.frames[0]!.role).toBe("illegal");
    expect(planHighlights(state({ placement: { datacenterId: "dc-1", row: 0, position: 3, previewSpecId: null, previewLegal: true } }), hall).ghost).toBeNull();
  });

  it("ignores state that belongs to another datacenter", () => {
    const plan = planHighlights(state({ selection: { kind: "rack", datacenterId: "dc-9", rackId: "r1", row: 0, position: 0 } }), hall);
    expect(plan.frames).toEqual([]);
  });

  it("district move: only legal destinations are framed", () => {
    const rect = (x: number) => ({ minX: x, maxX: x + 10, minZ: 0, maxZ: 10 });
    const ctx: HighlightContext = {
      district: { lots: new Map([["dc-1", rect(0)], ["dc-2", rect(20)], ["dc-3", rect(40)]]), lotRects: new Map([["us:1:1", rect(60)], ["us:2:2", rect(80)]]), legalTargets: new Set(["dc-2"]) },
    };
    const plan = planHighlights(state({ move: { sourceDcId: "dc-1", placementId: "r1", stage: "map", legalTargets: ["dc-2"] } }), ctx);
    expect(plan.frames.map((f) => f.key)).toEqual(["legal:target:dc-2"]);
    const hoverIllegal = planHighlights(
      state({ move: { sourceDcId: "dc-1", placementId: "r1", stage: "map", legalTargets: ["dc-2"] }, hover: { kind: "datacenter", datacenterId: "dc-3" } }),
      ctx,
    );
    expect(hoverIllegal.frames.map((f) => f.role)).toEqual(["legal", "illegal"]);
  });

  it("district: hovering a free lot frames THAT lot, hovering an infrastructure lot frames it as a hover", () => {
    const rect = (x: number) => ({ minX: x, maxX: x + 10, minZ: 0, maxZ: 10 });
    const ctx: HighlightContext = { district: { lots: new Map(), lotRects: new Map([["us:1:1", rect(60)], ["us:2:2", rect(80)]]), legalTargets: new Set() } };
    const free = planHighlights(state({ hover: { kind: "buildLot", regionId: "us", lotId: "us:2:2" } }), ctx);
    expect(free.frames.map((f) => [f.role, f.key, f.cx])).toEqual([["buildLot", "buildLot:build:us:2:2", 85]]);
    const infra = planHighlights(state({ hover: { kind: "infrastructure", regionId: "us", lotId: "us:1:1", infrastructureKind: "power_station" } }), ctx);
    expect(infra.frames.map((f) => [f.role, f.cx])).toEqual([["hover", 65]]);
    expect(planHighlights(state({ hover: { kind: "buildLot", regionId: "us", lotId: "gone" } }), ctx).frames).toEqual([]);
  });
});

describe("HighlightRenderer", () => {
  it("pools frames, only re-applies changed plans and frees everything on dispose", () => {
    const renderer = new HighlightRenderer();
    new Group().add(renderer.object);
    const plan = planHighlights(state({ placement: { datacenterId: "dc-1", row: 0, position: 3, previewSpecId: "C1", previewLegal: true } }), hall);
    expect(renderer.apply(plan)).toBe(true);
    expect(renderer.apply(plan)).toBe(false);
    expect(renderer.activeFrameCount).toBe(1);
    expect(renderer.ghost).not.toBeNull();
    expect(renderer.apply({ frames: [], ghost: null })).toBe(true);
    expect(renderer.activeFrameCount).toBe(0);
    expect(renderer.ghost).toBeNull();
    renderer.dispose();
    expect(renderer.object.parent).toBeNull();
  });

  it("builds a frame of twelve bars", () => {
    const g = frameGeometry(2, 3, 1, 0.1);
    expect(g.getAttribute("position").count).toBe(96);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(1);
    expect(g.boundingBox!.max.y).toBeCloseTo(1.5);
  });
});
