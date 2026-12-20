import { BoxGeometry, Color, Matrix4, MeshBasicMaterial, Vector3, type BufferAttribute } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { InstancedMeshSync } from "./instancedMeshSync.js";
import { ResourceTracker } from "./resourceTracker.js";

const geometry = new BoxGeometry(1, 2, 1);
const material = new MeshBasicMaterial();

function at(x: number, y = 0, z = 0): Matrix4 {
  return new Matrix4().makeTranslation(x, y, z);
}

function attr(target: InstancedMeshSync<string>, name: string): BufferAttribute {
  return target.mesh.geometry.getAttribute(name) as BufferAttribute;
}

function positionOf(sync: InstancedMeshSync<string>, id: string): Vector3 {
  return new Vector3().setFromMatrixPosition(sync.getMatrix(id)!);
}

let sync: InstancedMeshSync<string> | undefined;
afterEach(() => {
  sync?.dispose();
  sync = undefined;
});

describe("InstancedMeshSync", () => {
  it("adds instances, writes matrices and publishes the count", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4 });
    expect(sync.mesh.count).toBe(0);
    expect(sync.upsert("a", { matrix: at(1) })).toBe(true);
    expect(sync.upsert("b", { matrix: at(2) })).toBe(true);
    expect(sync.flush()).toBe(true);
    expect(sync.mesh.count).toBe(2);
    expect(sync.mesh.visible).toBe(true);
    expect(positionOf(sync, "a").x).toBe(1);
    expect(positionOf(sync, "b").x).toBe(2);
    expect(sync.has("a")).toBe(true);
    expect(sync.getMatrix("missing")).toBeUndefined();
  });

  it("only marks buffers dirty when a value actually changed", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4, colors: true });
    sync.upsert("a", { matrix: at(1), color: new Color(1, 0, 0) });
    sync.flush();
    const matrixVersion = sync.mesh.instanceMatrix.version;
    const colorVersion = sync.mesh.instanceColor!.version;

    expect(sync.upsert("a", { matrix: at(1), color: new Color(1, 0, 0) })).toBe(false);
    expect(sync.flush()).toBe(false);
    expect(sync.mesh.instanceMatrix.version).toBe(matrixVersion);
    expect(sync.mesh.instanceColor!.version).toBe(colorVersion);
  });

  it("treats float32-rounded values as unchanged", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4, colors: true, attributes: { aValue: 1 } });
    const matrix = at(0.1, 0.2, 0.3);
    sync.upsert("a", { matrix, color: new Color(0.2, 0.7, 0.9), attributes: { aValue: [0.3] } });
    sync.flush();
    const versions = [
      sync.mesh.instanceMatrix.version,
      sync.mesh.instanceColor!.version,
      attr(sync, "aValue").version,
    ];
    expect(sync.upsert("a", { matrix: at(0.1, 0.2, 0.3), color: new Color(0.2, 0.7, 0.9), attributes: { aValue: [0.3] } })).toBe(false);
    expect(sync.flush()).toBe(false);
    expect([
      sync.mesh.instanceMatrix.version,
      sync.mesh.instanceColor!.version,
      attr(sync, "aValue").version,
    ]).toEqual(versions);
  });

  it("moves an instance by rewriting only its matrix range", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 8, colors: true });
    for (let i = 0; i < 5; i += 1) sync.upsert(`r${i}`, { matrix: at(i), color: new Color(0, 1, 0) });
    sync.flush();
    sync.mesh.instanceMatrix.clearUpdateRanges(); // the renderer does this after uploading
    sync.mesh.instanceColor!.clearUpdateRanges();
    const colorVersion = sync.mesh.instanceColor!.version;
    const matrixVersion = sync.mesh.instanceMatrix.version;

    expect(sync.upsert("r3", { matrix: at(30) })).toBe(true);
    expect(sync.flush()).toBe(true);
    expect(positionOf(sync, "r3").x).toBe(30);
    expect(sync.mesh.instanceMatrix.version).toBe(matrixVersion + 1);
    expect(sync.mesh.instanceColor!.version).toBe(colorVersion);
    expect(sync.mesh.instanceMatrix.updateRanges).toEqual([{ start: 3 * 16, count: 16 }]);
  });

  it("recolours by rewriting only the colour buffer", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 8 });
    sync.upsert("a", { matrix: at(0) });
    sync.upsert("b", { matrix: at(1), color: new Color(0, 0, 1) });
    sync.flush();
    sync.mesh.instanceColor!.clearUpdateRanges();
    expect(sync.getColor("a")!.toArray()).toEqual([1, 1, 1]);
    expect(sync.getColor("b")!.toArray()).toEqual([0, 0, 1]);
    const matrixVersion = sync.mesh.instanceMatrix.version;
    const colorVersion = sync.mesh.instanceColor!.version;

    sync.upsert("a", { color: new Color(1, 0.5, 0) });
    sync.flush();
    expect(sync.getColor("a")!.toArray()).toEqual([1, 0.5, 0]);
    expect(sync.mesh.instanceMatrix.version).toBe(matrixVersion);
    expect(sync.mesh.instanceColor!.version).toBe(colorVersion + 1);
    expect(sync.mesh.instanceColor!.updateRanges).toEqual([{ start: 0, count: 3 }]);
  });

  it("merges update ranges across flushes the renderer has not consumed yet", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 16 });
    for (let i = 0; i < 10; i += 1) sync.upsert(`r${i}`, { matrix: at(i) });
    sync.flush();
    sync.mesh.instanceMatrix.clearUpdateRanges(); // what the renderer does after uploading
    sync.upsert("r2", { matrix: at(20) });
    sync.flush();
    sync.upsert("r7", { matrix: at(70) });
    sync.flush();
    expect(sync.mesh.instanceMatrix.updateRanges).toEqual([{ start: 2 * 16, count: 6 * 16 }]);
  });

  it("removes by swapping the last instance into the freed slot", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 8, colors: true });
    sync.upsert("a", { matrix: at(1), color: new Color(1, 0, 0) });
    sync.upsert("b", { matrix: at(2), color: new Color(0, 1, 0) });
    sync.upsert("c", { matrix: at(3), color: new Color(0, 0, 1) });
    sync.flush();

    expect(sync.remove("a")).toBe(true);
    expect(sync.remove("a")).toBe(false);
    sync.flush();
    expect(sync.mesh.count).toBe(2);
    expect(sync.allocator.slotOf("c")).toBe(0);
    expect(positionOf(sync, "c").x).toBe(3);
    expect(sync.getColor("c")!.toArray()).toEqual([0, 0, 1]);
    expect(positionOf(sync, "b").x).toBe(2);
    expect(sync.has("a")).toBe(false);
  });

  it("hides the mesh when empty and clears in one call", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4 });
    sync.upsert("a", { matrix: at(1) });
    sync.flush();
    sync.clear();
    sync.clear(); // already empty: no-op
    sync.flush();
    expect(sync.count).toBe(0);
    expect(sync.mesh.visible).toBe(false);
    expect(sync.mesh.boundingSphere).toBeNull();
  });

  it("grows in chunks by recreating the mesh, keeping data and disposing the old buffers", () => {
    const tracker = new ResourceTracker();
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4, colors: true, tracker });
    const parentChildren = () => sync!.object.children.length;
    const first = sync.mesh;
    for (let i = 0; i < 4; i += 1) sync.upsert(`r${i}`, { matrix: at(i), color: new Color(i / 10, 0, 0) });
    sync.flush();
    expect(sync.mesh).toBe(first);
    expect(sync.reallocationCount).toBe(0);

    sync.upsert("r4", { matrix: at(4), color: new Color(0.4, 0, 0) });
    sync.flush();
    expect(sync.mesh).not.toBe(first);
    expect(sync.capacity).toBe(8);
    expect(sync.reallocationCount).toBe(1);
    expect(parentChildren()).toBe(1);
    for (let i = 0; i < 5; i += 1) {
      expect(positionOf(sync, `r${i}`).x).toBe(i);
      expect(sync.getColor(`r${i}`)!.r).toBeCloseTo(i / 10, 6);
    }
    const snapshot = tracker.snapshot();
    expect(snapshot.created.meshes).toBe(2);
    expect(snapshot.disposed.meshes).toBe(1);
    expect(tracker.orphans(sync.object).meshes).toBe(0);
  });

  it("trims capacity after a mass removal", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4 });
    for (let i = 0; i < 20; i += 1) sync.upsert(`r${i}`, { matrix: at(i) });
    sync.flush();
    expect(sync.capacity).toBe(20);
    for (let i = 4; i < 20; i += 1) sync.remove(`r${i}`);
    sync.flush();
    expect(sync.capacity).toBe(8);
    expect(sync.count).toBe(4);
    for (let i = 0; i < 4; i += 1) expect(positionOf(sync, `r${i}`).x).toBe(i);
  });

  it("keeps the bounding sphere correct for culling after add, move and remove", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 8 });
    sync.upsert("a", { matrix: at(0) });
    sync.upsert("b", { matrix: at(100) });
    sync.flush();
    const contains = (point: Vector3) => sync!.mesh.boundingSphere!.containsPoint(point);
    expect(contains(new Vector3(0, 0, 0))).toBe(true);
    expect(contains(new Vector3(100, 0, 0))).toBe(true);

    sync.upsert("b", { matrix: at(-300) });
    sync.flush();
    expect(contains(new Vector3(-300, 0, 0))).toBe(true);
    expect(contains(new Vector3(100, 0, 0))).toBe(false);

    sync.remove("b");
    sync.flush();
    expect(contains(new Vector3(-300, 0, 0))).toBe(false);
    expect(contains(new Vector3(0, 0, 0))).toBe(true);
  });

  it("supports custom per-instance attributes on a derived geometry and leaves the injected geometry untouched", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4, attributes: { aOverlay: 2 } });
    expect(sync.mesh.geometry).not.toBe(geometry);
    expect(geometry.getAttribute("aOverlay")).toBeUndefined();
    expect(sync.mesh.geometry.getAttribute("position")).toBe(geometry.getAttribute("position"));
    sync.upsert("a", { matrix: at(0), attributes: { aOverlay: [0.25, 0.75] } });
    sync.upsert("b", { matrix: at(1) });
    sync.flush();
    expect(sync.getAttribute("a", "aOverlay")).toEqual([0.25, 0.75]);
    expect(sync.getAttribute("b", "aOverlay")).toEqual([0, 0]);
    expect(sync.getAttribute("a", "missing")).toBeUndefined();

    const attribute = attr(sync, "aOverlay");
    const version = attribute.version;
    expect(sync.upsert("a", { attributes: { aOverlay: [0.25, 0.75] } })).toBe(false);
    sync.flush();
    expect(attribute.version).toBe(version);

    sync.upsert("b", { attributes: { aOverlay: [1, 1] } });
    sync.flush();
    expect(attribute.version).toBe(version + 1);

    sync.remove("a"); // b (slot 1) moves into slot 0, attribute included
    sync.flush();
    expect(sync.getAttribute("b", "aOverlay")).toEqual([1, 1]);

    for (let i = 0; i < 6; i += 1) sync.upsert(`n${i}`, { matrix: at(i), attributes: { aOverlay: [i, i] } });
    sync.flush(); // growth keeps attribute data
    expect(sync.getAttribute("b", "aOverlay")).toEqual([1, 1]);
    expect(sync.getAttribute("n5", "aOverlay")).toEqual([5, 5]);
    expect(attr(sync, "aOverlay")).not.toBe(attribute);
  });

  it("rejects unknown or short attribute writes and use after dispose", () => {
    sync = new InstancedMeshSync<string>({ geometry, material, chunkSize: 4, attributes: { aOverlay: 2 } });
    expect(() => sync!.upsert("a", { attributes: { nope: [1] } })).toThrow(/unknown instance attribute/);
    expect(() => sync!.upsert("b", { attributes: { aOverlay: [1] } })).toThrow(/needs 2 values/);
    sync.dispose();
    sync.dispose(); // idempotent
    expect(() => sync!.upsert("c")).toThrow(/disposed/);
    expect(() => sync!.remove("c")).toThrow(/disposed/);
    expect(() => sync!.flush()).toThrow(/disposed/);
    expect(() => sync!.clear()).toThrow(/disposed/);
    sync = undefined;
  });

  it("configures every (re)created mesh and disposes derived geometry with the sync", () => {
    const tracker = new ResourceTracker();
    const configured: string[] = [];
    const local = new InstancedMeshSync<string>({
      geometry,
      material,
      chunkSize: 2,
      attributes: { aOverlay: 1 },
      name: "demo",
      tracker,
      configureMesh: (mesh) => {
        mesh.castShadow = true;
        configured.push(mesh.name);
      },
    });
    for (let i = 0; i < 3; i += 1) local.upsert(`r${i}`, { matrix: at(i) });
    local.flush();
    expect(configured).toEqual(["demo", "demo"]);
    expect(local.mesh.castShadow).toBe(true);
    local.dispose();
    const snapshot = tracker.snapshot();
    expect(snapshot.live.meshes).toBe(0);
    expect(snapshot.live.geometries).toBe(0);
  });
});
