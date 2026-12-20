import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene, Texture } from "three";
import { describe, expect, it, vi } from "vitest";
import { AssetLoader, type AssetBackend } from "./assetLoader.js";
import { SceneController } from "./sceneController.js";
import type { SceneModule, SceneModuleFactories } from "./sceneModule.js";
import { createDefaultSceneFactories } from "./scenes/defaultScenes.js";
import { createPlaceholderScene, DISTRICT_SPEC, placeholderLabel, WORLD_SPEC } from "./scenes/placeholderScene.js";
import type { SceneBounds, SceneId } from "./types.js";

const bounds: SceneBounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, minDistance: 1, maxDistance: 2, defaultDistance: 1.5 };

/** Counts dispose() calls on everything a module creates, so tests can prove the lifecycle frees GPU resources. */
function trackedModule(id: SceneId, log: string[]) {
  const geometry = new BoxGeometry();
  const material = new MeshBasicMaterial({ map: new Texture() });
  const root = new Group();
  root.add(new Mesh(geometry, material));
  const counts = { geometry: 0, material: 0, texture: 0 };
  geometry.addEventListener("dispose", () => (counts.geometry += 1));
  material.addEventListener("dispose", () => (counts.material += 1));
  material.map!.addEventListener("dispose", () => (counts.texture += 1));
  const module: SceneModule<{ n: number }> = {
    id,
    root,
    bounds,
    mount: vi.fn((_ctx, route) => void log.push(`mount:${id}:${route.scene}`)),
    update: vi.fn(() => false),
    unmount: vi.fn(() => void log.push(`unmount:${id}`)),
    dispose: vi.fn(() => void log.push(`dispose:${id}`)),
    preload: vi.fn(async () => void log.push(`preload:${id}`)),
  };
  return { module, counts };
}

function setup() {
  const log: string[] = [];
  const tracked = {
    world: trackedModule("world", log),
    district: trackedModule("district", log),
    hall: trackedModule("hall", log),
  };
  const factories: SceneModuleFactories<{ n: number }> = {
    world: vi.fn(() => tracked.world.module),
    district: vi.fn(() => tracked.district.module),
    hall: vi.fn(() => tracked.hall.module),
  };
  const backend: AssetBackend = { fetchBytes: async () => new ArrayBuffer(1), parse: async () => ({ scene: new Group() }) };
  const assets = new AssetLoader(backend);
  const releaseScene = vi.spyOn(assets, "releaseScene");
  const invalidate = vi.fn();
  const container = new Scene();
  const controller = new SceneController<{ n: number }>({ container, factories, assets, invalidate });
  return { controller, tracked, factories, log, container, invalidate, releaseScene };
}

describe("SceneController", () => {
  it("creates scenes lazily and mounts exactly one root at a time", () => {
    const { controller, factories, container, tracked } = setup();
    expect(factories.world).not.toHaveBeenCalled();
    controller.activate({ scene: "world" });
    expect(container.children).toEqual([tracked.world.module.root]);
    expect(factories.district).not.toHaveBeenCalled();
    controller.activate({ scene: "district", regionId: "us_east" });
    expect(container.children).toEqual([tracked.district.module.root]);
    expect(controller.activeId).toBe("district");
    expect(controller.bounds).toBe(bounds);
  });

  it("disposes geometries, materials and textures of a scene it leaves (district/hall) but keeps the world alive", () => {
    const { controller, tracked, log, releaseScene } = setup();
    controller.activate({ scene: "world" });
    controller.activate({ scene: "district", regionId: "us_east" });
    expect(tracked.world.counts).toEqual({ geometry: 0, material: 0, texture: 0 });
    expect(controller.loadedSceneIds).toEqual(["world", "district"]);

    controller.activate({ scene: "hall", datacenterId: "dc-1" });
    expect(tracked.district.module.dispose).toHaveBeenCalledTimes(1);
    expect(tracked.district.counts).toEqual({ geometry: 1, material: 1, texture: 1 });
    expect(releaseScene).toHaveBeenCalledWith("district");
    expect(controller.loadedSceneIds).toEqual(["world", "hall"]);
    expect(log.indexOf("unmount:district")).toBeLessThan(log.indexOf("dispose:district"));
    expect(log.indexOf("dispose:district")).toBeLessThan(log.indexOf("mount:hall:hall"));
  });

  it("recreates a disposed scene on re-entry (fresh module from the factory)", () => {
    const { controller, factories } = setup();
    controller.activate({ scene: "district", regionId: "a" });
    controller.activate({ scene: "world" });
    controller.activate({ scene: "district", regionId: "b" });
    expect(factories.district).toHaveBeenCalledTimes(2);
  });

  it("dispose() unmounts the active scene and frees every loaded scene exactly once", () => {
    const { controller, tracked, container } = setup();
    controller.activate({ scene: "world" });
    controller.activate({ scene: "hall", datacenterId: "dc-1" });
    controller.dispose();
    controller.dispose(); // idempotent
    for (const id of ["world", "hall"] as const) {
      expect(tracked[id].module.dispose).toHaveBeenCalledTimes(1);
      expect(tracked[id].counts).toEqual({ geometry: 1, material: 1, texture: 1 });
    }
    expect(container.children).toHaveLength(0);
    expect(controller.activeId).toBeNull();
    expect(() => controller.activate({ scene: "world" })).toThrow(/disposed/);
  });

  it("re-mounts the same scene for a new route without recreating or disposing it", () => {
    const { controller, tracked, factories } = setup();
    controller.activate({ scene: "district", regionId: "a" });
    controller.activate({ scene: "district", regionId: "b" });
    expect(factories.district).toHaveBeenCalledTimes(1);
    expect(tracked.district.module.unmount).toHaveBeenCalledTimes(1);
    expect(tracked.district.module.mount).toHaveBeenCalledTimes(2);
    expect(tracked.district.module.dispose).not.toHaveBeenCalled();
  });

  it("forwards the model on change and while animating only (demand rendering)", () => {
    const { controller, tracked, invalidate } = setup();
    controller.activate({ scene: "world" });
    const update = tracked.world.module.update as ReturnType<typeof vi.fn>;
    expect(controller.update(0.016)).toBe(false); // first update after mount delivers the (undefined) model
    expect(update).toHaveBeenCalledTimes(1);
    expect(controller.update(0.016)).toBe(false);
    expect(update).toHaveBeenCalledTimes(1); // idle: nothing forwarded

    invalidate.mockClear();
    controller.setModel({ n: 1 });
    expect(invalidate).toHaveBeenCalledTimes(1);
    controller.update(0.016);
    expect(update).toHaveBeenLastCalledWith({ n: 1 }, 0.016);

    update.mockReturnValueOnce(true);
    controller.setModel({ n: 2 });
    expect(controller.update(0.016)).toBe(true); // module reports an animation => keep rendering
    update.mockReturnValue(false);
    expect(controller.update(0.016)).toBe(false);
    expect(controller.update(0.016)).toBe(false);
    expect(update).toHaveBeenCalledTimes(4);
  });

  it("preload delegates to the target scene while another scene is still active", async () => {
    const { controller, tracked, log } = setup();
    controller.activate({ scene: "world" });
    await controller.preload({ scene: "hall", datacenterId: "dc-1" });
    expect(tracked.hall.module.preload).toHaveBeenCalledTimes(1);
    expect(controller.activeId).toBe("world");
    expect(log).toContain("preload:hall");
  });

  it("discards a preloaded-but-never-activated scene, but never the active or kept-alive ones", async () => {
    const { controller, tracked } = setup();
    controller.activate({ scene: "world" });
    await controller.preload({ scene: "hall", datacenterId: "dc-1" });
    expect(controller.loadedSceneIds).toEqual(["world", "hall"]);
    controller.discard("hall");
    expect(tracked.hall.module.dispose).toHaveBeenCalledTimes(1);
    expect(controller.loadedSceneIds).toEqual(["world"]);
    controller.discard("world"); // active + kept alive
    expect(controller.loadedSceneIds).toEqual(["world"]);
  });

  it("invalidates when a scene is activated", () => {
    const { controller, invalidate } = setup();
    controller.activate({ scene: "world" });
    expect(invalidate).toHaveBeenCalled();
  });
});

describe("placeholder scenes", () => {
  it("builds ground, grid, posts and a label for each scene with its own bounds", () => {
    const factories = createDefaultSceneFactories();
    const world = factories.world();
    const district = factories.district();
    const hall = factories.hall();
    expect(world.id).toBe("world");
    // The real district is sized from its generated layout, so it is no longer smaller than the placeholder world.
    expect(district.bounds.maxX).toBeGreaterThan(hall.bounds.maxX);
    expect(world.root.getObjectByName("ocean")).toBeDefined(); // the real world map (#123) replaced the placeholder
  });

  it("labels the route and frees its resources through the controller (traverse-and-count)", () => {
    expect(placeholderLabel(WORLD_SPEC, { scene: "world" })).toBe("World");
    expect(placeholderLabel(DISTRICT_SPEC, { scene: "district", regionId: "eu_west" })).toBe("District · eu_west");

    const module = createPlaceholderScene(DISTRICT_SPEC);
    const geometries = new Set<unknown>();
    const materials = new Set<unknown>();
    const textures = new Set<unknown>();
    module.root.traverse((object) => {
      const node = object as Mesh;
      if (node.geometry) geometries.add(node.geometry);
      const material = node.material as MeshBasicMaterial | undefined;
      if (material) {
        materials.add(material);
        if (material.map) textures.add(material.map);
      }
    });
    const disposed = { geometries: 0, materials: 0, textures: 0 };
    for (const g of geometries) (g as Mesh["geometry"]).addEventListener("dispose", () => (disposed.geometries += 1));
    for (const m of materials) (m as MeshBasicMaterial).addEventListener("dispose", () => (disposed.materials += 1));
    for (const t of textures) (t as Texture).addEventListener("dispose", () => (disposed.textures += 1));

    const assets = new AssetLoader({ fetchBytes: async () => new ArrayBuffer(0), parse: async () => ({ scene: new Group() }) });
    const controller = new SceneController({
      container: new Scene(),
      factories: { world: () => createPlaceholderScene(WORLD_SPEC), district: () => module, hall: () => createPlaceholderScene(WORLD_SPEC) },
      assets,
      invalidate: () => undefined,
    });
    controller.activate({ scene: "district", regionId: "eu_west" });
    controller.dispose();

    expect(geometries.size).toBeGreaterThanOrEqual(3);
    expect(textures.size).toBe(1);
    expect(disposed).toEqual({ geometries: geometries.size, materials: materials.size, textures: textures.size });
  });
});
