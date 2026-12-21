import { describe, expect, it } from "vitest";
import { Box3 } from "three";
import {
  COOLANT_FITTING_LAYOUT,
  COOLANT_TRENCH_Y,
  buildCoolantFittingGeometry,
  buildCoolantNetworkGeometry,
  buildCoolantSample,
  buildGrateTileGeometry,
  type CoolantNetworkSpec,
} from "./coolantPipes";
import { FLOOR_TILE } from "./dimensions";
import { countVertices, groupOf, meshOf } from "./geo";
import { buildFloorSlabGeometry } from "./shells";
import { countDrawCallsByMaterial, getMaterials, usesOnlyRegisteredMaterials } from "./materials";
import { boxOf, fingerprint } from "./testUtils";

const spec: CoolantNetworkSpec = {
  segments: [
    { kind: "trunk", line: "supply", axis: "x", x: 2, y: -0.19, z: -0.13, length: 4, radius: 0.05 },
    { kind: "trunk", line: "return", axis: "z", x: 4, y: -0.1, z: 1, length: 2, radius: 0.05 },
    { kind: "branch", line: "supply", axis: "z", x: 1, y: -0.19, z: 0.5, length: 1, radius: 0.032 },
    { kind: "riser", line: "supply", axis: "y", x: 1, y: -0.035, z: 1, length: 0.31, radius: 0.032 },
  ],
  joints: [{ line: "supply", x: 1, y: -0.19, z: -0.13, size: 0.13 }],
  trench: [{ x0: 0, x1: 4.3, z0: -0.3, z1: 0.3 }],
};

const geometryGroup = (geometry: ReturnType<typeof buildCoolantNetworkGeometry>) => groupOf("t", meshOf(geometry, getMaterials().palette));

describe("coolant pipes (render)", () => {
  it("merges every segment, joint and trench liner into one geometry that stays inside the requested extent", () => {
    const group = geometryGroup(buildCoolantNetworkGeometry(spec));
    const box = boxOf(group);
    expect(box.min.x).toBeGreaterThanOrEqual(-0.06);
    expect(box.max.x).toBeLessThanOrEqual(4.31);
    expect(box.min.y).toBeGreaterThanOrEqual(COOLANT_TRENCH_Y - 0.03); // nothing sinks below the slab (-0.24)
    expect(box.min.y).toBeLessThanOrEqual(COOLANT_TRENCH_Y);
    expect(box.max.y).toBeLessThanOrEqual(0.12 + 0.04);
    expect(box.min.z).toBeGreaterThanOrEqual(-0.31);
    expect(box.max.z).toBeLessThanOrEqual(2.06);
    expect(countDrawCallsByMaterial(group).total).toBe(1);
    expect(usesOnlyRegisteredMaterials(group)).toBe(true);
  });

  it("is deterministic and keeps a small vertex budget", () => {
    expect(fingerprint(geometryGroup(buildCoolantNetworkGeometry(spec)))).toBe(fingerprint(geometryGroup(buildCoolantNetworkGeometry(spec))));
    // 2 trunks (8 sides) + a branch box + a 6-sided riser + a joint box + a liner
    expect(countVertices(geometryGroup(buildCoolantNetworkGeometry(spec)))).toBeLessThan(250);
  });

  it("skips zero-length segments", () => {
    const empty = buildCoolantNetworkGeometry({ segments: [{ ...spec.segments[0]!, length: 0 }], joints: [], trench: [] });
    expect(empty.getAttribute("position")).toBeUndefined();
  });

  it("builds a one-tile grating that sits at the floor top and stays within the tile", () => {
    const grate = geometryGroup(buildGrateTileGeometry());
    const box = boxOf(grate);
    expect(box.max.y).toBeCloseTo(0, 5);
    expect(box.min.y).toBeGreaterThan(-0.1);
    expect(box.max.x - box.min.x).toBeCloseTo(FLOOR_TILE, 3);
    expect(box.max.z - box.min.z).toBeCloseTo(FLOOR_TILE, 3);
    expect(countVertices(grate)).toBeLessThan(300);
    expect(fingerprint(grate)).toBe(fingerprint(geometryGroup(buildGrateTileGeometry())));
    expect(usesOnlyRegisteredMaterials(grate)).toBe(true);
  });

  it.each(["connected", "capped"] as const)("builds the %s fitting on top of both risers, in front of the rack", (kind) => {
    const group = geometryGroup(buildCoolantFittingGeometry(kind));
    const box: Box3 = boxOf(group);
    const { riserOffsetX, riserOffsetZ, rackFrontZ } = COOLANT_FITTING_LAYOUT;
    expect(box.min.x).toBeCloseTo(-riserOffsetX - 0.06, 1);
    expect(box.max.x).toBeCloseTo(riserOffsetX + 0.06, 1);
    expect(box.max.z).toBeGreaterThan(riserOffsetZ);
    expect(box.min.z).toBeGreaterThanOrEqual(rackFrontZ);
    expect(box.max.y).toBeLessThan(0.2);
    expect(countVertices(group)).toBeLessThan(150);
    expect(fingerprint(group)).toBe(fingerprint(geometryGroup(buildCoolantFittingGeometry(kind))));
    expect(usesOnlyRegisteredMaterials(group)).toBe(true);
  });

  it("builds the gallery sample from registered materials in three draw calls", () => {
    const sample = buildCoolantSample(4);
    expect(usesOnlyRegisteredMaterials(sample)).toBe(true);
    expect(countDrawCallsByMaterial(sample).total).toBe(4); // pipes, grating, connected + capped fittings
    expect(fingerprint(sample)).toBe(fingerprint(buildCoolantSample(4)));
  });
});

describe("floor slab with trench cuts", () => {
  const area = (geometry: ReturnType<typeof buildFloorSlabGeometry>): number => {
    // the slab is made of axis-aligned boxes: sum of the top faces (normal +Y) gives the slab's top area
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const index = geometry.index!;
    let total = 0;
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      if (normal.getY(a) < 0.99) continue;
      const ux = position.getX(b) - position.getX(a);
      const uz = position.getZ(b) - position.getZ(a);
      const vx = position.getX(c) - position.getX(a);
      const vz = position.getZ(c) - position.getZ(a);
      total += Math.abs(ux * vz - uz * vx) / 2;
    }
    return total;
  };

  it("is a single box without cuts and keeps its outline with cuts", () => {
    const plain = buildFloorSlabGeometry(10, 8, "concrete");
    expect(plain.getAttribute("position").count).toBe(24);
    expect(area(plain)).toBeCloseTo(80, 4);
    const cuts = [
      { x0: -3, x1: 4, z0: -0.3, z1: 0.3 },
      { x0: 3.7, x1: 4.3, z0: -3, z1: 3 },
      { x0: -20, x1: -19, z0: 0, z1: 1 }, // outside: ignored
    ];
    const cut = buildFloorSlabGeometry(10, 8, "concrete", cuts);
    expect(area(cut)).toBeCloseTo(80 - 4.2 - 3.6 + 0.3 * 0.6, 4); // the overlap of the two cuts counts once
    cut.computeBoundingBox();
    expect(cut.boundingBox!.min.x).toBeCloseTo(-5, 5);
    expect(cut.boundingBox!.max.z).toBeCloseTo(4, 5);
    expect(cut.boundingBox!.max.y).toBeCloseTo(0, 5);
  });
});
