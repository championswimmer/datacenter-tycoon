import { describe, expect, it } from "vitest";
import { Box3, Mesh, Vector3 } from "three";
import type { InfrastructureKind } from "@datacenter-tycoon/game-logic";
import {
  INFRASTRUCTURE_LOT_KINDS,
  INFRASTRUCTURE_LOT_LABELS,
  buildInfrastructureLot,
  type InfrastructureLotProp,
} from "./infrastructureLots";
import { getMaterials, usesOnlyRegisteredMaterials } from "./materials";
import { fingerprint } from "./testUtils";

const SIZES = [
  { width: 24, depth: 24 },
  { width: 16, depth: 20 },
  { width: 32, depth: 22 },
] as const;

const meshOf = (p: InfrastructureLotProp): Mesh => new Mesh(p.geometry, getMaterials().palette);
const boundsOf = (p: InfrastructureLotProp): Box3 => new Box3().setFromBufferAttribute(p.geometry.getAttribute("position") as never);
const verts = (p: InfrastructureLotProp): number => p.geometry.getAttribute("position").count;
const inside = (b: Box3, v: Vector3): boolean => b.expandByScalar(1e-6).containsPoint(v);

describe.each(INFRASTRUCTURE_LOT_KINDS)("infrastructure lot %s", (kind: InfrastructureKind) => {
  it("stays within the vertex budget per tier", () => {
    expect(verts(buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 3 }))).toBeLessThanOrEqual(4000);
    expect(verts(buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 3, tier: "low" }))).toBeLessThanOrEqual(1500);
    expect(verts(buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 3, tier: "low" }))).toBeLessThan(
      verts(buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 3, tier: "high" })),
    );
  });

  it.each(SIZES)("fits its $width x $depth footprint, centred, ground at y = 0, sensible height", ({ width, depth }) => {
    for (const tier of ["high", "low"] as const) {
      for (let seed = 0; seed < 6; seed += 1) {
        const p = buildInfrastructureLot(kind, { width, depth, seed, tier });
        const b = boundsOf(p);
        expect(b.min.x).toBeGreaterThanOrEqual(-width / 2 - 1e-4);
        expect(b.max.x).toBeLessThanOrEqual(width / 2 + 1e-4);
        expect(b.min.z).toBeGreaterThanOrEqual(-depth / 2 - 1e-4);
        expect(b.max.z).toBeLessThanOrEqual(depth / 2 + 1e-4);
        expect(b.min.y).toBeCloseTo(0, 5);
        expect(b.max.x - b.min.x).toBeGreaterThan(width * 0.85);
        expect(b.max.z - b.min.z).toBeGreaterThan(depth * 0.85);
        expect(b.max.y).toBeGreaterThan(3);
        expect(b.max.y).toBeLessThan(45);
        expect(p.footprint).toEqual({ width, depth });
      }
    }
  });

  it("is deterministic for the same seed and varies across seeds", () => {
    const opts = { width: 24, depth: 24 };
    const a = fingerprint(meshOf(buildInfrastructureLot(kind, { ...opts, seed: 7 })));
    expect(fingerprint(meshOf(buildInfrastructureLot(kind, { ...opts, seed: 7 })))).toBe(a);
    const prints = new Set(Array.from({ length: 8 }, (_, seed) => fingerprint(meshOf(buildInfrastructureLot(kind, { ...opts, seed })))));
    expect(prints.size).toBeGreaterThan(1);
    const f1 = buildInfrastructureLot(kind, { ...opts, seed: 7 }).anchors.feed;
    expect(buildInfrastructureLot(kind, { ...opts, seed: 7 }).anchors.feed.equals(f1)).toBe(true);
  });

  it("uses only the shared palette material", () => {
    expect(usesOnlyRegisteredMaterials(meshOf(buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 1 })))).toBe(true);
    const uv = buildInfrastructureLot(kind, { width: 24, depth: 24, seed: 1 }).geometry.getAttribute("uv");
    expect(uv.count).toBeGreaterThan(0);
  });

  it.each(SIZES)("keeps anchors inside the bounds ($width x $depth)", ({ width, depth }) => {
    for (const tier of ["high", "low"] as const) {
      for (let seed = 0; seed < 6; seed += 1) {
        const p = buildInfrastructureLot(kind, { width, depth, seed, tier });
        const b = boundsOf(p);
        expect(inside(b.clone(), p.anchors.feed), "feed").toBe(true);
        expect(inside(b.clone(), p.anchors.gate), "gate").toBe(true);
        for (const s of p.anchors.stacks ?? []) expect(inside(b.clone(), s), "stack").toBe(true);
        expect(p.anchors.gate.z).toBeGreaterThan(depth * 0.45);
      }
    }
  });

  it("exposes a label", () => {
    expect(INFRASTRUCTURE_LOT_LABELS[kind].length).toBeGreaterThan(3);
  });
});

describe("infrastructure lot anchors", () => {
  it("power station has two stack tops near the top of the prop; cooling plant has a tower top each; the others none", () => {
    const power = buildInfrastructureLot("power_station", { width: 24, depth: 24, seed: 2 });
    expect(power.anchors.stacks).toHaveLength(2);
    const top = boundsOf(power).max.y;
    const ys = power.anchors.stacks!.map((s) => s.y);
    for (const y of ys) expect(y).toBeGreaterThan(top * 0.75);
    expect(Math.max(...ys)).toBeCloseTo(top, 1);
    const cooling = buildInfrastructureLot("cooling_plant", { width: 24, depth: 24, seed: 2 });
    expect(cooling.anchors.stacks!.length).toBeGreaterThanOrEqual(2);
    expect(buildInfrastructureLot("network_switch", { width: 24, depth: 24, seed: 2 }).anchors.stacks).toBeUndefined();
    expect(buildInfrastructureLot("substation", { width: 24, depth: 24, seed: 2 }).anchors.stacks).toBeUndefined();
  });

  it("labels every kind", () => {
    expect(Object.keys(INFRASTRUCTURE_LOT_LABELS).sort()).toEqual([...INFRASTRUCTURE_LOT_KINDS].sort());
    expect(INFRASTRUCTURE_LOT_LABELS.power_station).toBe("Power station");
  });
});
