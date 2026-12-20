import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import { AssetLoader, type AssetBackend } from "./assetLoader.js";
import { CameraPrefsStore, CAMERA_PREFS_KEY } from "./cameraPrefs.js";
import { Engine } from "./engine.js";
import type { SceneModule, SceneModuleFactories } from "./sceneModule.js";
import type { SceneBounds, SceneId, SceneRoute } from "./types.js";

const bounds = (half: number): SceneBounds => ({
  minX: -half,
  maxX: half,
  minZ: -half,
  maxZ: half,
  minDistance: 10,
  maxDistance: 200,
  defaultDistance: 100,
});

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

function setup(options: { preloadGate?: Promise<void>; districtFocus?: () => { x: number; z: number } | null } = {}) {
  const log: string[] = [];
  const make = (id: SceneId, half: number): SceneModule => {
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    return {
      id,
      root,
      bounds: bounds(half),
      preload: vi.fn(async () => {
        log.push(`preload:${id}`);
        if (id !== "world") await options.preloadGate;
      }),
      mount: vi.fn((_ctx, route: SceneRoute) => void log.push(`mount:${id}:${"regionId" in route ? route.regionId : "datacenterId" in route ? route.datacenterId : ""}`)),
      update: vi.fn(() => false),
      ...(id === "district" && options.districtFocus ? { focus: options.districtFocus } : {}),
      dispose: vi.fn(),
    };
  };
  const factories: SceneModuleFactories = {
    world: () => make("world", 120),
    district: () => make("district", 80),
    hall: () => make("hall", 30),
  };
  const assets = new AssetLoader({ fetchBytes: async () => new ArrayBuffer(0), parse: async () => ({ scene: new Group() }) });
  const scene = new Scene();
  const element = document.createElement("div");
  element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const storage = memoryStorage();
  const prefs = new CameraPrefsStore(storage, 0, (fn) => (fn(), 0), () => undefined);
  const invalidate = vi.fn();
  const fades: number[] = [];
  const cameraChanges: unknown[] = [];
  const engine = new Engine({
    scene,
    domElement: element,
    invalidate,
    assets,
    factories,
    prefs,
    onFade: (o) => fades.push(o),
    onCameraChange: (c) => cameraChanges.push(c),
  });
  engine.resize(800, 600);
  return { engine, scene, element, log, invalidate, fades, storage, prefs, cameraChanges, assets };
}

/** Runs frames until the engine stops asking for more (or `maxMs`). Returns elapsed ms. */
async function runUntilIdle(engine: Engine, maxMs = 3000, stepMs = 16) {
  let ms = 0;
  await Promise.resolve();
  while (ms < maxMs) {
    ms += stepMs;
    const more = engine.frame(stepMs / 1000);
    await Promise.resolve();
    if (!more && !engine.isTransitioning) break;
  }
  return ms;
}

describe("Engine", () => {
  it("shows the first route immediately, with the camera on that scene's bounds", () => {
    const { engine, scene } = setup();
    engine.navigate({ scene: "world" });
    expect(engine.controller.activeId).toBe("world");
    expect(scene.children).toHaveLength(1);
    expect(engine.rig.currentBounds.maxX).toBe(120);
    expect(engine.isTransitioning).toBe(false);
    engine.dispose();
  });

  it("transitions to another scene: preloads during the fade, swaps at full cover, finishes under 1 s", async () => {
    const { engine, log, fades } = setup();
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "district", regionId: "us_east" });
    expect(engine.isTransitioning).toBe(true);
    expect(log).toContain("preload:district");
    expect(engine.controller.activeId).toBe("world"); // not yet swapped
    const ms = await runUntilIdle(engine);
    expect(ms).toBeLessThan(1000);
    expect(engine.controller.activeId).toBe("district");
    expect(engine.controller.route).toEqual({ scene: "district", regionId: "us_east" });
    expect(engine.rig.currentBounds.maxX).toBe(80);
    expect(Math.max(...fades)).toBe(1);
    expect(fades[fades.length - 1]).toBe(0);
    expect(log.indexOf("preload:district")).toBeLessThan(log.indexOf("mount:district:us_east"));
    engine.dispose();
  });

  it("moves a scene's camera to its focus point once the scene knows it (district: frame the datacenters)", async () => {
    let ready = false;
    const { engine } = setup({ districtFocus: () => (ready ? { x: 30, z: -50 } : null) });
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "district", regionId: "us_east" });
    await runUntilIdle(engine);
    expect(engine.rig.getState().target).toEqual([0, 0]); // layout not built yet: keep waiting
    ready = true;
    engine.frame(0.016);
    expect(engine.rig.getState().target).toEqual([30, -50]);
    engine.dispose();
  });

  it("does not yank the camera to the focus point once the player has moved it", async () => {
    let ready = false;
    const { engine, element } = setup({ districtFocus: () => (ready ? { x: 30, z: -50 } : null) });
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "district", regionId: "us_east" });
    await runUntilIdle(engine);
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
    ready = true;
    engine.frame(0.016);
    expect(engine.rig.getState().target).not.toEqual([30, -50]);
    engine.dispose();
  });

  it("holds the cover until the next scene has finished preloading", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { engine } = setup({ preloadGate: gate });
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "hall", datacenterId: "dc-1" });
    for (let i = 0; i < 80; i += 1) engine.frame(0.016); // well past the 350 ms fade-out
    expect(engine.controller.activeId).toBe("world");
    expect(engine.isTransitioning).toBe(true);
    release();
    await runUntilIdle(engine);
    expect(engine.controller.activeId).toBe("hall");
    engine.dispose();
  });

  it("ignores navigation to the current or already-pending route", () => {
    const { engine, log } = setup();
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "hall", datacenterId: "dc-1" });
    engine.navigate({ scene: "hall", datacenterId: "dc-1" });
    expect(log.filter((l) => l === "preload:hall")).toHaveLength(1);
    engine.dispose();
  });

  it("retargets a navigation that arrives mid-fade to the latest route", async () => {
    const { engine } = setup();
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "district", regionId: "a" });
    engine.frame(0.1);
    engine.navigate({ scene: "hall", datacenterId: "dc-2" });
    await runUntilIdle(engine);
    expect(engine.controller.route).toEqual({ scene: "hall", datacenterId: "dc-2" });
    expect(engine.controller.loadedSceneIds).not.toContain("district");
    engine.dispose();
  });

  it("restores each scene's last yaw and zoom (per-scene camera prefs) and persists them under the dedicated key", async () => {
    const { engine, storage } = setup();
    engine.navigate({ scene: "world" });
    engine.rig.rotateSteps(1);
    engine.rig.zoomBy(2);
    engine.navigate({ scene: "district", regionId: "x" });
    await runUntilIdle(engine);
    expect(engine.rig.getView()).toEqual({ yawIndex: 0, zoom: 1 }); // district had no saved view
    engine.navigate({ scene: "world" });
    await runUntilIdle(engine);
    expect(engine.rig.getView().yawIndex).toBe(1);
    expect(engine.rig.getView().zoom).toBeCloseTo(2, 6);
    const stored = JSON.parse(storage.data.get(CAMERA_PREFS_KEY)!);
    expect(stored.scenes.world.yawIndex).toBe(1);
    engine.dispose();
  });

  it("applies persisted prefs on startup (reload restores the camera) including the projection", () => {
    const storage = memoryStorage();
    storage.setItem(
      CAMERA_PREFS_KEY,
      JSON.stringify({ version: 2, projection: "orthographic", scenes: { district: { yawIndex: 2, zoom: 1.5 } } }),
    );
    const prefs = new CameraPrefsStore(storage, 0, (fn) => (fn(), 0), () => undefined);
    const engine = new Engine({
      scene: new Scene(),
      domElement: document.createElement("div"),
      invalidate: () => undefined,
      assets: new AssetLoader({ fetchBytes: async () => new ArrayBuffer(0), parse: async () => ({ scene: new Group() }) }),
      factories: {
        world: () => { throw new Error("unused"); },
        district: () => ({ id: "district", root: new Group(), bounds: bounds(100), mount: () => undefined, update: () => false, dispose: () => undefined }),
        hall: () => { throw new Error("unused"); },
      },
      prefs,
    });
    expect(engine.projection).toBe("orthographic");
    engine.navigate({ scene: "district", regionId: "r" });
    expect(engine.rig.getView()).toEqual({ yawIndex: 2, zoom: 1.5 });
    engine.dispose();
  });

  it("switches projection, persists it and hands the new camera to the renderer", () => {
    const { engine, cameraChanges, prefs } = setup();
    expect(cameraChanges).toHaveLength(1);
    engine.setProjection("orthographic");
    expect(cameraChanges[1]).toBe(engine.rig.orthographic);
    expect(prefs.projection).toBe("orthographic");
    engine.setProjection("orthographic");
    expect(cameraChanges).toHaveLength(2);
    engine.dispose();
  });

  it("goes idle (no more frames requested) once the camera and scene settle", async () => {
    const { engine } = setup();
    engine.navigate({ scene: "world" });
    engine.frame(0.016);
    expect(engine.frame(0.016)).toBe(false);
    engine.rig.rotateSteps(1);
    expect(engine.frame(0.016)).toBe(true);
    await runUntilIdle(engine);
    expect(engine.frame(0.016)).toBe(false);
    engine.dispose();
  });

  it("blocks camera input during a transition and forwards selects otherwise", () => {
    const { engine } = setup();
    const element = (engine as unknown as { options: { domElement: HTMLElement } }).options.domElement;
    const selected: unknown[] = [];
    engine.select.subscribe((event) => selected.push(event));
    engine.navigate({ scene: "world" });
    const click = (x: number) => {
      for (const type of ["pointerdown", "pointerup"]) {
        const e = new MouseEvent(type, { button: 0, clientX: x, clientY: 300, bubbles: true }) as unknown as Record<string, unknown>;
        e.pointerId = 1;
        e.pointerType = "mouse";
        element.dispatchEvent(e as unknown as Event);
      }
    };
    click(400);
    expect(selected).toHaveLength(1);
    engine.navigate({ scene: "hall", datacenterId: "dc-1" });
    click(400);
    expect(selected).toHaveLength(1);
    engine.dispose();
  });

  it("dispose frees every loaded scene and detaches input; later frames are no-ops", () => {
    const { engine, scene } = setup();
    engine.navigate({ scene: "world" });
    engine.dispose();
    expect(scene.children).toHaveLength(0);
    expect(engine.frame(0.016)).toBe(false);
    engine.navigate({ scene: "world" }); // ignored
    expect(engine.controller.activeId).toBeNull();
  });
});
