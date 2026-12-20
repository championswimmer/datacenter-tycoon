import { describe, expect, it } from "vitest";
import { InstancedMesh, ShaderLib, Vector3 } from "three";
import { buildForest, buildTreeGeometry, TREE_VARIANTS } from "./trees";
import { CITY_BUILDING_KINDS, buildCityBuilding, cityBuildingFootprint } from "./cityBuildings";
import {
  VEHICLE_KINDS,
  buildCarGeometry,
  buildTruckGeometry,
  createRoadSpline,
  createVehicleFleet,
  planFleet,
  splinePose,
} from "./vehicles";
import {
  buildWorkerGeometry,
  createWorkerCrowd,
  getWorkerMaterial,
  patchWorkerShader,
  planWorkers,
  setWorkerTime,
  workerUniforms,
} from "./workers";
import { countDrawCallsByMaterial, getMaterials, usesOnlyRegisteredMaterials } from "./materials";
import { groupOf } from "./geo";
import { sizeOf } from "./testUtils";

const dims = (g: { computeBoundingBox(): void; boundingBox: import("three").Box3 | null }): Vector3 => {
  g.computeBoundingBox();
  return g.boundingBox!.getSize(new Vector3());
};

describe("trees (#119)", () => {
  it("has three distinct, cheap variants with plausible heights", () => {
    expect(TREE_VARIANTS).toHaveLength(3);
    const counts = TREE_VARIANTS.map((v) => buildTreeGeometry(v).getAttribute("position").count);
    expect(new Set(counts).size).toBe(3);
    for (const v of TREE_VARIANTS) {
      const g = buildTreeGeometry(v);
      expect(g.getAttribute("position").count).toBeLessThan(400);
      expect(dims(g).y).toBeGreaterThan(4);
      expect(dims(g).y).toBeLessThan(8);
      expect(g.boundingBox!.min.y).toBeCloseTo(0, 3);
    }
  });

  it("scatters a forest deterministically in at most 3 draw calls", () => {
    const points = Array.from({ length: 500 }, (_, i) => ({ x: (i % 25) * 4, z: Math.floor(i / 25) * 4 }));
    const a = buildForest({ seed: 5, points });
    const b = buildForest({ seed: 5, points });
    const c = buildForest({ seed: 6, points });
    const counts = (g: typeof a) => g.children.map((m) => (m as InstancedMesh).count);
    expect(counts(a)).toEqual(counts(b));
    expect(counts(a)).not.toEqual(counts(c));
    expect(counts(a).reduce((x, y) => x + y, 0)).toBe(500);
    expect(countDrawCallsByMaterial(a).total).toBeLessThanOrEqual(3);
    expect(usesOnlyRegisteredMaterials(a)).toBe(true);
  });
});

describe("city buildings (#119)", () => {
  it.each(CITY_BUILDING_KINDS)("%s builds a grounded, cheap merged geometry", (kind) => {
    const g = buildCityBuilding(kind, { variant: 2 });
    const s = dims(g);
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 3);
    expect(s.y).toBeGreaterThan(2.5);
    expect(g.getAttribute("position").count).toBeLessThan(2500);
    const fp = cityBuildingFootprint(kind);
    expect(s.x).toBeLessThanOrEqual(fp.width + 1.5);
  });

  it("variants change colours/heights, and the build is deterministic", () => {
    const a = buildCityBuilding("office", { variant: 0 });
    const b = buildCityBuilding("office", { variant: 3 });
    expect(dims(b).y).toBeGreaterThan(dims(a).y);
    expect(Array.from(buildCityBuilding("house", { variant: 1 }).getAttribute("uv").array)).toEqual(
      Array.from(buildCityBuilding("house", { variant: 1 }).getAttribute("uv").array),
    );
    expect(Array.from(buildCityBuilding("house", { variant: 0 }).getAttribute("uv").array)).not.toEqual(
      Array.from(buildCityBuilding("house", { variant: 1 }).getAttribute("uv").array),
    );
  });
});

describe("vehicles (#119 #121)", () => {
  it("builds a car and a truck with sensible metric sizes", () => {
    const car = dims(buildCarGeometry());
    expect(car.z).toBeGreaterThan(3.5);
    expect(car.z).toBeLessThan(5);
    expect(car.y).toBeLessThan(2);
    const truck = dims(buildTruckGeometry());
    expect(truck.z).toBeGreaterThan(car.z);
    expect(truck.y).toBeGreaterThan(car.y);
  });

  it("spline pose is on the path and heading follows the tangent", () => {
    const path = createRoadSpline([{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }]);
    const p0 = splinePose(path, 0);
    const p1 = splinePose(path, 0.01);
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(0);
    // moving along +x → heading ≈ +90° (model faces +Z; ry = atan2(dx, dz))
    const dir = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    expect(Math.abs(Math.atan2(Math.sin(p0.heading - dir), Math.cos(p0.heading - dir)))).toBeLessThan(0.3);
    // closed path wraps
    expect(splinePose(path, 1.25).x).toBeCloseTo(splinePose(path, 0.25).x, 6);
    // lane offset shifts sideways, not along
    const off = splinePose(path, 0.1, 2);
    const base = splinePose(path, 0.1, 0);
    expect(Math.hypot(off.x - base.x, off.z - base.z)).toBeCloseTo(2, 5);
    expect(() => createRoadSpline([{ x: 0, z: 0 }])).toThrow();
    // open path clamps
    const open = createRoadSpline([{ x: 0, z: 0 }, { x: 10, z: 0 }], false);
    expect(splinePose(open, 5).x).toBeCloseTo(10, 5);
  });

  it("a fleet moves over time and stays inside draw-call limits", () => {
    const paths = [createRoadSpline([{ x: -30, z: -30 }, { x: 30, z: -30 }, { x: 30, z: 30 }, { x: -30, z: 30 }])];
    const fleet = createVehicleFleet(paths, planFleet(11, 100, 1));
    expect(fleet.count).toBe(100);
    expect(fleet.meshes.reduce((n, m) => n + m.count, 0)).toBe(100);
    expect(fleet.meshes.length).toBeLessThanOrEqual(VEHICLE_KINDS.length);
    const before = Array.from(fleet.meshes[0]!.instanceMatrix.array.slice(12, 15));
    fleet.update(5);
    const after = Array.from(fleet.meshes[0]!.instanceMatrix.array.slice(12, 15));
    expect(after).not.toEqual(before);
  });
});

describe("workers (#121)", () => {
  it("worker is a 1.75 m hard-hat character with limb attributes", () => {
    const g = buildWorkerGeometry();
    const s = dims(g);
    expect(s.y).toBeGreaterThan(1.6);
    expect(s.y).toBeLessThan(1.9);
    expect(g.index!.count / 3).toBeLessThan(200);
    const swing = g.getAttribute("limbSwing");
    const vals = new Set<number>();
    for (let i = 0; i < swing.count; i += 1) vals.add(swing.getX(i));
    expect([...vals].sort()).toEqual([-1, 0, 1]);
    expect(g.getAttribute("limbPivot")).toBeDefined();
  });

  it("patches the lambert vertex shader for walk, bob and patrol; guards missing chunks", () => {
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: ShaderLib.lambert.vertexShader };
    patchWorkerShader(shader);
    expect(shader.vertexShader).toContain("attribute float limbSwing");
    expect(shader.vertexShader).toContain("attribute vec3 patrol");
    expect(shader.vertexShader).toContain("attribute float workerPhase");
    expect(shader.vertexShader).toContain("transformed.xz += patrol.xy");
    expect(shader.uniforms.uTime).toBe(workerUniforms.uTime);
    expect(() => patchWorkerShader({ uniforms: {}, vertexShader: "" })).toThrow(/missing chunk/);
    setWorkerTime(3);
    expect(workerUniforms.uTime.value).toBe(3);
  });

  it("300 workers + 100 vehicles cost at most 10 draw calls", () => {
    const workers = createWorkerCrowd(planWorkers(3, 300, 80, 80));
    const paths = [createRoadSpline([{ x: -40, z: -40 }, { x: 40, z: -40 }, { x: 40, z: 40 }, { x: -40, z: 40 }])];
    const fleet = createVehicleFleet(paths, planFleet(3, 100, 1));
    const root = groupOf("crowd", workers.group, fleet.group);
    const report = countDrawCallsByMaterial(root);
    expect(workers.meshes.reduce((n, m) => n + m.count, 0)).toBe(300);
    expect(report.total).toBeLessThanOrEqual(10);
    expect(report.byName["worker"]).toBeLessThanOrEqual(2);
    expect(usesOnlyRegisteredMaterials(root)).toBe(true);
    expect(getWorkerMaterial()).toBe(getWorkerMaterial());
    expect(getMaterials().palette).toBeDefined();
  });

  it("instance attributes are per-mesh while vertex buffers are shared", () => {
    const a = createWorkerCrowd([{ x: 0, z: 0, phase: 0.5, patrolX: 2, patrolZ: 0 }]);
    const b = createWorkerCrowd([{ x: 1, z: 0 }]);
    const ma = a.meshes[0]!;
    const mb = b.meshes[0]!;
    expect(ma.geometry.getAttribute("position")).toBe(mb.geometry.getAttribute("position"));
    expect(ma.geometry.getAttribute("workerPhase").getX(0)).toBe(0.5);
    expect(ma.geometry.getAttribute("patrol").getX(0)).toBe(2);
    expect(mb.geometry.getAttribute("patrol").getX(0)).toBe(0);
  });

  it("planning is deterministic", () => {
    expect(planWorkers(1, 10, 20, 20)).toEqual(planWorkers(1, 10, 20, 20));
    expect(planWorkers(1, 10, 20, 20)).not.toEqual(planWorkers(2, 10, 20, 20));
    expect(planFleet(1, 10, 2)).toEqual(planFleet(1, 10, 2));
  });

  it("size sanity of a crowd group", () => {
    const crowd = createWorkerCrowd(planWorkers(9, 20, 10, 10));
    expect(sizeOf(crowd.group).x).toBeGreaterThan(0);
  });
});
