import { BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Texture } from "three";
import { describe, expect, it } from "vitest";
import { ResourceTracker, countReachableResources } from "./resourceTracker.js";

describe("ResourceTracker", () => {
  it("counts created and disposed resources once each", () => {
    const tracker = new ResourceTracker();
    const geometry = tracker.trackGeometry(new BoxGeometry());
    tracker.trackGeometry(geometry); // idempotent
    const material = tracker.trackMaterial(new MeshBasicMaterial());
    const texture = tracker.trackTexture(new Texture());
    expect(tracker.snapshot().live).toEqual({ geometries: 1, materials: 1, textures: 1, meshes: 0 });
    geometry.dispose();
    geometry.dispose(); // a second dispose event must not double count
    material.dispose();
    texture.dispose();
    const snapshot = tracker.snapshot();
    expect(snapshot.created).toEqual({ geometries: 1, materials: 1, textures: 1, meshes: 0 });
    expect(snapshot.disposed).toEqual({ geometries: 1, materials: 1, textures: 1, meshes: 0 });
    expect(snapshot.live).toEqual({ geometries: 0, materials: 0, textures: 0, meshes: 0 });
  });

  it("reports live-but-unreachable resources as orphans and counts reachable ones", () => {
    const tracker = new ResourceTracker();
    const root = new Group();
    const texture = tracker.trackTexture(new Texture());
    const material = tracker.trackMaterial(new MeshBasicMaterial({ map: texture }));
    const geometry = tracker.trackGeometry(new BoxGeometry());
    const instanced = tracker.trackMesh(new InstancedMesh(geometry, material, 2));
    instanced.instanceColor = null;
    root.add(instanced, new Mesh(geometry, [material, new MeshBasicMaterial()]));
    const stray = tracker.trackGeometry(new BoxGeometry());

    expect(tracker.orphans(root)).toEqual({ geometries: 1, materials: 0, textures: 0, meshes: 0 });
    const reachable = countReachableResources(root);
    expect(reachable).toMatchObject({ geometries: 1, materials: 2, textures: 1, meshes: 1 });
    expect(reachable.attributes).toBeGreaterThan(1);

    expect(tracker.orphans(root, [stray]).geometries).toBe(0); // retained by an owner on purpose
    stray.dispose();
    expect(tracker.orphans(root).geometries).toBe(0);
    root.remove(instanced);
    expect(tracker.orphans(root).meshes).toBe(1);
  });
});
