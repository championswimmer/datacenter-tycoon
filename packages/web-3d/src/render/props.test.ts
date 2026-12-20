import { describe, expect, it } from "vitest";
import { InstancedMesh, Mesh, type Object3D } from "three";
import { buildSolarArray, solarLayout, SOLAR_MAX_TABLES } from "./solar";
import {
  buildCoolingPlant,
  buildCoolingTowerGeometry,
  buildDryCoolerGeometry,
  coolingPlantLayout,
} from "./cooling";
import {
  buildGeneratorYard,
  buildSubstation,
  generatorCount,
  generatorYardLayout,
  substationLayout,
  transformerCount,
} from "./power";
import { buildPowerLine, buildPoleGeometry, sagCurve, samplePath } from "./powerLines";
import {
  CANONICAL_MASK,
  E,
  N,
  S,
  W,
  assembleRoadGrid,
  buildFence,
  buildParkingLot,
  buildRoadTileGeometry,
  maskAt,
  roadTileForMask,
  rotateMask,
  type RoadTileKind,
} from "./roads";
import {
  buildFloorTileGeometry,
  buildHallCoolingUnit,
  buildNetworkRack,
  buildPdu,
  buildRaisedFloor,
  hallCoolingUnitKind,
} from "./hallEquipment";
import { countDrawCallsByMaterial, getMaterials, usesOnlyRegisteredMaterials } from "./materials";
import { boxOf, fingerprint, sizeOf } from "./testUtils";
import { countVertices } from "./geo";
import { ROAD_TILE } from "./dimensions";
import { Vector3 } from "three";

const allShared = (o: Object3D): boolean => usesOnlyRegisteredMaterials(o);

describe("solar arrays (#108)", () => {
  it("scales the panel count with capacity and caps it", () => {
    expect(solarLayout(0).count).toBe(0);
    expect(solarLayout(-5).count).toBe(0);
    expect(solarLayout(Number.NaN).count).toBe(0);
    expect(solarLayout(8).count).toBe(1);
    expect(solarLayout(80).count).toBe(10);
    expect(solarLayout(1e9).count).toBe(SOLAR_MAX_TABLES);
    expect(solarLayout(400).count).toBeGreaterThan(solarLayout(100).count);
  });

  it("is one instanced draw call whose bounds match the layout", () => {
    const g = buildSolarArray(200);
    const layout = solarLayout(200);
    const mesh = g.children[0] as InstancedMesh;
    expect(mesh.count).toBe(layout.count);
    expect(countDrawCallsByMaterial(g).total).toBe(1);
    const size = sizeOf(g);
    expect(size.x).toBeGreaterThanOrEqual(layout.width * 0.95);
    expect(size.x).toBeLessThanOrEqual(layout.width + 0.5);
    expect(allShared(g)).toBe(true);
    expect(fingerprint(buildSolarArray(200))).toBe(fingerprint(g));
  });

  it("empty group for zero capacity", () => {
    expect(buildSolarArray(0).children).toHaveLength(0);
  });
});

describe("cooling (#109)", () => {
  it("tower is a hyperbolic lathe: waist narrower than base and top", () => {
    const g = buildCoolingTowerGeometry({ height: 9, baseRadius: 3 });
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(9, 0);
    const pos = g.getAttribute("position");
    const radiusAt = (yMin: number, yMax: number, pick: (a: number, b: number) => number, init: number): number => {
      let r = init;
      for (let i = 0; i < pos.count; i += 1) {
        const y = pos.getY(i);
        if (y >= yMin && y <= yMax) r = pick(r, Math.hypot(pos.getX(i), pos.getZ(i)));
      }
      return r;
    };
    const waist = radiusAt(6, 7, Math.min, Infinity);
    expect(waist).toBeLessThan(radiusAt(0.5, 1.5, Math.max, 0));
    expect(waist).toBeLessThan(radiusAt(8.5, 9.1, Math.max, 0));
  });

  it("dry cooler width grows with fans", () => {
    const a = buildDryCoolerGeometry(2);
    const b = buildDryCoolerGeometry(4);
    a.computeBoundingBox();
    b.computeBoundingBox();
    expect(b.boundingBox!.max.x).toBeGreaterThan(a.boundingBox!.max.x);
  });

  it("the plant differs visibly for air, hybrid and liquid", () => {
    const air = buildCoolingPlant("air");
    const hybrid = buildCoolingPlant("hybrid");
    const liquid = buildCoolingPlant("liquid");
    expect(coolingPlantLayout("air").towers).toBe(0);
    expect(coolingPlantLayout("hybrid").towers).toBe(1);
    expect(coolingPlantLayout("liquid").towers).toBe(2);
    expect(new Set([fingerprint(air), fingerprint(hybrid), fingerprint(liquid)]).size).toBe(3);
    expect(sizeOf(liquid).y).toBeGreaterThan(sizeOf(hybrid).y);
    expect(sizeOf(hybrid).y).toBeGreaterThan(sizeOf(air).y);
    for (const g of [air, hybrid, liquid]) {
      expect(allShared(g)).toBe(true);
      expect(countDrawCallsByMaterial(g).total).toBeLessThanOrEqual(3);
    }
  });
});

describe("generators, substation and transformer yard (#110)", () => {
  it("sizes from capacity params", () => {
    expect(generatorCount(0)).toBe(0);
    expect(generatorCount(25)).toBe(1);
    expect(generatorCount(160)).toBe(4);
    expect(generatorCount(1e9)).toBe(12);
    expect(transformerCount(0)).toBe(1);
    expect(transformerCount(60)).toBe(1);
    expect(transformerCount(2500)).toBe(4);
    expect(transformerCount(1e9)).toBe(6);
    expect(substationLayout(2500).width).toBeGreaterThan(substationLayout(60).width - 1e-9);
  });

  it("generator yard instances every set in one draw call (plus pad)", () => {
    const y = buildGeneratorYard(160);
    expect((y.getObjectByName("generators") as InstancedMesh).count).toBe(4);
    expect(countDrawCallsByMaterial(y).total).toBe(2);
    expect(sizeOf(y).x).toBeGreaterThanOrEqual(generatorYardLayout(160).width);
    expect(buildGeneratorYard(0).children).toHaveLength(0);
    expect(allShared(y)).toBe(true);
  });

  it("substation grows with grid import and stays batched", () => {
    const small = buildSubstation(60);
    const big = buildSubstation(3000);
    expect((big.getObjectByName("transformers") as InstancedMesh).count).toBe(4);
    expect(sizeOf(big).x).toBeGreaterThan(sizeOf(small).x);
    expect(countDrawCallsByMaterial(big).total).toBe(3);
    expect(fingerprint(buildSubstation(3000))).toBe(fingerprint(big));
    expect(allShared(big)).toBe(true);
  });
});

describe("power poles and lines (#111)", () => {
  const path = [
    { x: 0, z: 0 },
    { x: 60, z: 0 },
    { x: 60, z: 40 },
  ];

  it("resamples a path at even spacing including both ends", () => {
    const s = samplePath(path, 20);
    expect(s[0]).toMatchObject({ x: 0, z: 0 });
    expect(s[s.length - 1]).toMatchObject({ x: 60, z: 40 });
    expect(s.length).toBe(6);
    expect(samplePath([{ x: 0, z: 0 }], 10)).toEqual([]);
  });

  it("sag curve hangs below the chord", () => {
    const c = sagCurve(new Vector3(0, 7, 0), new Vector3(20, 7, 0), 1);
    expect(c.getPoint(0.5).y).toBeCloseTo(6, 5);
    expect(c.getPoint(0).y).toBe(7);
  });

  it("instances poles and merges all wires into one mesh", () => {
    const g = buildPowerLine({ path, poleSpacing: 20 });
    const poles = g.getObjectByName("poles") as InstancedMesh;
    expect(poles.count).toBe(6);
    expect(countDrawCallsByMaterial(g).total).toBe(2);
    const wires = g.getObjectByName("wires") as Mesh;
    wires.geometry.computeBoundingBox();
    // wires hang below the attach point but above the ground
    expect(wires.geometry.boundingBox!.min.y).toBeGreaterThan(5);
    expect(wires.geometry.boundingBox!.max.y).toBeLessThanOrEqual(7.5);
    expect(g.userData.spans).toBe(5);
    expect(allShared(g)).toBe(true);
    expect(fingerprint(buildPowerLine({ path, poleSpacing: 20 }))).toBe(fingerprint(g));
  });

  it("pole height matches the request", () => {
    const geo = buildPoleGeometry(9);
    geo.computeBoundingBox();
    expect(geo.boundingBox!.max.y).toBeCloseTo(9 - 0.5 + 0.06, 0);
  });

  it("returns an empty group for degenerate paths", () => {
    expect(buildPowerLine({ path: [{ x: 1, z: 1 }] }).children).toHaveLength(0);
    expect(buildPowerLine({ path: [{ x: 1, z: 1 }, { x: 1, z: 1 }] }).children).toHaveLength(0);
  });
});

describe("road tile set (#112)", () => {
  const kinds = Object.keys(CANONICAL_MASK) as RoadTileKind[];

  it("every non-empty mask maps to a tile+rotation that reproduces it", () => {
    for (let mask = 1; mask < 16; mask += 1) {
      const choice = roadTileForMask(mask);
      expect(choice, `mask ${mask}`).not.toBeNull();
      expect(rotateMask(CANONICAL_MASK[choice!.kind], choice!.quarterTurns)).toBe(mask);
    }
    expect(roadTileForMask(0)).toBeNull();
  });

  it("derives masks from a boolean grid", () => {
    const grid = [
      [false, true, false],
      [true, true, true],
      [false, true, false],
    ];
    expect(maskAt(grid, 1, 1)).toBe(N | E | S | W);
    expect(maskAt(grid, 0, 1)).toBe(S);
    expect(maskAt(grid, 0, 0)).toBe(0);
    expect(maskAt(grid, 5, 5)).toBe(0);
  });

  it("each tile is ROAD_TILE wide and has lane markings (more vertices than a bare slab)", () => {
    for (const kind of kinds) {
      const g = buildRoadTileGeometry(kind);
      g.computeBoundingBox();
      const size = g.boundingBox!.getSize(new Vector3());
      expect(size.x).toBeCloseTo(ROAD_TILE, 3);
      expect(size.z).toBeCloseTo(ROAD_TILE, 3);
      expect(g.getAttribute("position").count).toBeGreaterThan(100);
      expect(g.getAttribute("position").count).toBeLessThan(2500);
    }
  });

  it("assembles any layout with at most one draw call per kind", () => {
    const grid = [
      [true, true, true, true],
      [true, false, false, true],
      [true, true, true, true],
      [false, false, true, false],
    ];
    const g = assembleRoadGrid(grid);
    const counts = g.userData.counts as Record<string, number>;
    expect(counts.corner).toBe(4);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(11);
    expect(countDrawCallsByMaterial(g).total).toBe(Object.keys(counts).length);
    expect(countDrawCallsByMaterial(g).total).toBeLessThanOrEqual(5);
    expect(allShared(g)).toBe(true);
    const size = sizeOf(g);
    expect(size.x).toBeCloseTo(4 * ROAD_TILE, 1);
    expect(assembleRoadGrid([]).children).toHaveLength(0);
  });

  it("builds parking lots and fences with the requested size", () => {
    const lot = buildParkingLot(6);
    expect(lot.userData.bays).toBe(12);
    expect(sizeOf(lot).x).toBeCloseTo(6 * 2.6 + 1, 2);
    const fence = buildFence(10);
    expect(sizeOf(fence).x).toBeCloseTo(10.08, 1);
    expect(sizeOf(fence).y).toBeCloseTo(1.8, 1);
    expect(allShared(lot) && allShared(fence)).toBe(true);
  });
});

describe("hall equipment (#113)", () => {
  it("picks CRAC / CRAH / CDU by cooling type and the models differ", () => {
    expect(hallCoolingUnitKind("air")).toBe("crac");
    expect(hallCoolingUnitKind("hybrid")).toBe("crah");
    expect(hallCoolingUnitKind("liquid")).toBe("cdu");
    const fps = (["air", "hybrid", "liquid"] as const).map((t) => fingerprint(buildHallCoolingUnit(t)));
    expect(new Set(fps).size).toBe(3);
    const unit = buildHallCoolingUnit("air");
    const size = sizeOf(unit);
    expect(size.x).toBeCloseTo(1.8, 1);
    expect(size.y).toBeGreaterThan(1.9);
    expect(allShared(unit)).toBe(true);
  });

  it("network racks differ by network type and are as tall as a 42U rack", () => {
    const racks = (["cat6", "cat8", "fiber"] as const).map((t) => buildNetworkRack(t));
    expect(new Set(racks.map(fingerprint)).size).toBe(3);
    expect(countVertices(racks[2]!)).toBeGreaterThan(countVertices(racks[0]!));
    for (const r of racks) {
      expect(boxOf(r).min.y).toBeCloseTo(0, 2);
      expect(sizeOf(r).y).toBeGreaterThan(2);
      expect(countDrawCallsByMaterial(r).total).toBe(1);
      expect(allShared(r)).toBe(true);
    }
  });

  it("builds a PDU and floor tiles", () => {
    const pdu = buildPdu();
    expect(sizeOf(pdu).y).toBeCloseTo(1.8, 1);
    const plain = buildFloorTileGeometry(false);
    const perf = buildFloorTileGeometry(true);
    expect(perf.getAttribute("position").count).toBeGreaterThan(plain.getAttribute("position").count);
  });

  it("covers a hall with instanced plain + perforated tiles in two draw calls", () => {
    const floor = buildRaisedFloor({ width: 12, depth: 6 });
    expect(floor.userData.cols).toBe(20);
    expect(floor.userData.rows).toBe(10);
    expect(floor.userData.perforatedTiles).toBeGreaterThan(0);
    expect(countDrawCallsByMaterial(floor).total).toBe(2);
    expect(sizeOf(floor).x).toBeCloseTo(12, 1);
    expect(allShared(floor)).toBe(true);
    const allPlain = buildRaisedFloor({ width: 3, depth: 3, perforated: () => false });
    expect(countDrawCallsByMaterial(allPlain).total).toBe(1);
  });
});

describe("shared materials", () => {
  it("all props reuse the singleton palette material", () => {
    const palette = getMaterials().palette;
    for (const o of [buildSolarArray(50), buildCoolingPlant("hybrid"), buildSubstation(500), buildNetworkRack("cat6")]) {
      o.traverse((c) => {
        if ((c as Mesh).isMesh) expect((c as Mesh).material).toBe(palette);
      });
    }
  });
});

describe("winding", () => {
  it("every merged building geometry has outward-facing normals (gable roofs are not inside-out)", async () => {
    const { gableRoof } = await import("./geo");
    const g = gableRoof(4, 2, 1, "roofRed");
    const pos = g.getAttribute("position");
    const nrm = g.getAttribute("normal");
    // average over the two slope faces: their normals must point upward
    let up = 0;
    for (let i = 0; i < pos.count; i += 1) if (pos.getY(i) > 0.9 && nrm.getY(i) > 0.3) up += 1;
    expect(up).toBeGreaterThan(0);
    // ridge vertices must never carry a downward-facing normal
    for (let i = 0; i < pos.count; i += 1) if (pos.getY(i) > 0.9) expect(nrm.getY(i)).toBeGreaterThanOrEqual(-1e-6);
  });
});
