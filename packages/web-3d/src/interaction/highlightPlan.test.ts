import type { RackSpecId } from "@datacenter-tycoon/game-logic";
import { Group } from "three";
import { describe, expect, it } from "vitest";
import { HighlightRenderer, frameGeometry } from "./highlights";
import { planHighlights, type HighlightContext } from "./highlightPlan";
import { INITIAL_INTERACTION, type InteractionState } from "./interactionStore";
import type { SlotStatus } from "./slotStatus";

const rack = { id: "r1", specId: "C1", kind: "compute", tier: 1, slot: { row: 1, position: 2 } };
const hallWith = (status: SlotStatus = "ok"): HighlightContext => ({
  hall: { datacenterId: "dc-1", grid: { rows: 4, positionsPerRow: 6 }, rackById: (id) => (id === "r1" ? rack : undefined), slotStatus: () => status },
});
const hall = hallWith();
const hoverSlot = { kind: "slot", datacenterId: "dc-1", row: 0, position: 3 } as const;
const hoverRack = { kind: "rack", datacenterId: "dc-1", rackId: "r1", row: 1, position: 2 } as const;
const building = (specId: "C1" | "C3" = "C3") => ({ datacenterId: "dc-1", specId: specId as RackSpecId });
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

  it("shows a ghost of the armed rack at the hovered slot, tinted by whether it may go in", () => {
    const legal = planHighlights(state({ build: building(), hover: hoverSlot }), hall);
    expect(legal.ghost).toMatchObject({ specId: "C3", heightU: 48, legal: true });
    expect(legal.frames.map((f) => f.role)).toEqual(["legal"]);
    const illegal = planHighlights(state({ build: building(), hover: hoverSlot }), hallWith("illegal"));
    expect(illegal.ghost?.legal).toBe(false);
    expect(illegal.frames.map((f) => f.role)).toEqual(["illegal"]);
    // The ghost follows the hover.
    const moved = planHighlights(state({ build: building(), hover: { ...hoverSlot, position: 4 } }), hall);
    expect(moved.ghost!.x).toBeGreaterThan(legal.ghost!.x);
  });

  it("draws no ghost and no frame on a slot that has just been filled, however stale the hover is", () => {
    expect(planHighlights(state({ build: building(), hover: hoverSlot }), hallWith("taken"))).toEqual({ frames: [], ghost: null });
  });

  it("without an armed rack a hovered slot is only framed; no hover (touch) means no ghost", () => {
    const plain = planHighlights(state({ hover: hoverSlot }), hall);
    expect(plain.frames.map((f) => f.role)).toEqual(["hover"]);
    expect(plain.ghost).toBeNull();
    expect(planHighlights(state({ build: building() }), hall)).toEqual({ frames: [], ghost: null });
    // Armed for another datacenter: the same as not armed.
    expect(planHighlights(state({ build: { datacenterId: "dc-9", specId: "C1" as RackSpecId }, hover: hoverSlot }), hall).ghost).toBeNull();
  });

  it("frames a rack hovered while building as not placeable, without a ghost over it", () => {
    const plan = planHighlights(state({ build: building(), hover: hoverRack }), hall);
    expect(plan.frames.map((f) => f.role)).toEqual(["illegal"]);
    expect(plan.ghost).toBeNull();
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
    const plan = planHighlights(state({ build: building("C1"), hover: hoverSlot }), hall);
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
