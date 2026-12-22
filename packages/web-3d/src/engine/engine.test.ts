import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import { AssetLoader, type AssetBackend } from "./assetLoader.js";
import { CameraPrefsStore, CAMERA_PREFS_KEY } from "./cameraPrefs.js";
import { Engine } from "./engine.js";
import type { SceneArrival, SceneFocus, SceneModule, SceneModuleFactories } from "./sceneModule.js";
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

function setup(
  options: {
    preloadGate?: Promise<void>;
    districtFocus?: (arrival?: SceneArrival) => SceneFocus | null;
    navigate?: (route: SceneRoute) => void;
    now?: () => number;
    onZoomOutProgress?: (progress: number) => void;
  } = {},
) {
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
      ...(id === "hall" ? { parentRoute: (): SceneRoute => ({ scene: "district", regionId: "r1" }) } : {}),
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
    ...(options.navigate ? { navigate: options.navigate } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.onZoomOutProgress ? { onZoomOutProgress: options.onZoomOutProgress } : {}),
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

  it("tells the scene where the player came from and zooms to the framing it asks for (district entered from a hall vs from the world)", async () => {
    const arrivals: (SceneArrival | undefined)[] = [];
    const { engine } = setup({
      districtFocus: (arrival) => {
        arrivals.push(arrival);
        return arrival?.from?.scene === "hall" ? { x: 30, z: -50, fit: { halfWidth: 20, halfHeight: 15 } } : { x: 0, z: 0, fit: { halfWidth: 40, halfHeight: 30 } };
      },
    });
    const tall = Math.tan((30 * Math.PI) / 360);
    engine.navigate({ scene: "hall", datacenterId: "dc-1" });
    engine.navigate({ scene: "district", regionId: "r1" });
    await runUntilIdle(engine);
    // The canvas size rides along so a scene can frame by how big things end up on screen (800×600 here).
    expect(arrivals.at(-1)).toEqual({ from: { scene: "hall", datacenterId: "dc-1" }, viewport: { width: 800, height: 600 } });
    expect(engine.rig.getState().target).toEqual([30, -50]);
    expect(engine.rig.getState().distance).toBeCloseTo(15 / tall, 6); // 800×600: the height is the tight side
    // Away and back from the world: the lot framing does not stick, the whole-region framing comes back.
    engine.navigate({ scene: "world" });
    await runUntilIdle(engine);
    engine.navigate({ scene: "district", regionId: "r1" });
    await runUntilIdle(engine);
    expect(arrivals.at(-1)).toEqual({ from: { scene: "world" }, viewport: { width: 800, height: 600 } });
    expect(engine.rig.getState().target).toEqual([0, 0]);
    expect(engine.rig.getState().distance).toBeCloseTo(30 / tall, 6);
    // The very first scene has nowhere it came from.
    const first = setup({ districtFocus: (arrival) => (arrivals.push(arrival), { x: 1, z: 1 }) });
    first.engine.navigate({ scene: "district", regionId: "r1" });
    first.engine.frame(0.016);
    expect(arrivals.at(-1)).toMatchObject({ from: null });
    first.engine.dispose();
    engine.dispose();
  });

  it("re-resolves the viewport-dependent bounds when the focus arrives, so a layout-sized scene frames correctly", async () => {
    let ready = false;
    const { engine } = setup({ districtFocus: () => (ready ? { x: 0, z: 0, fit: { halfWidth: 300, halfHeight: 200 } } : null) });
    engine.navigate({ scene: "world" });
    engine.navigate({ scene: "district", regionId: "r1" });
    await runUntilIdle(engine);
    // The scene's bounds change in place once its layout exists (as the district does).
    const module = engine.controller.activeModule!;
    module.bounds.fit = { halfWidth: 300, halfHeight: 200 };
    module.bounds.minDistance = 10;
    ready = true;
    engine.frame(0.016);
    const tall = Math.tan((30 * Math.PI) / 360);
    const fits = Math.max(200 / tall, 300 / (tall * (800 / 600))); // 800×600
    expect(engine.rig.resolvedBounds.maxDistance).toBeCloseTo(fits, 6);
    expect(engine.rig.getState().distance).toBeCloseTo(fits, 6);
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

  it("always renders the datacenter hall and the region view orthographic, whatever the chosen projection; the world map keeps the choice", async () => {
    const { engine, cameraChanges, prefs } = setup();
    engine.setProjection("perspective");
    engine.navigate({ scene: "world" });
    expect(engine.projection).toBe("perspective");
    engine.navigate({ scene: "hall", datacenterId: "dc" });
    await runUntilIdle(engine);
    expect(engine.projection).toBe("orthographic");
    expect(engine.rig.camera).toBe(engine.rig.orthographic);
    expect(cameraChanges.at(-1)).toBe(engine.rig.orthographic);
    // A choice made while in the hall is remembered for the other scenes but never leaves orthographic here.
    engine.setProjection("perspective");
    expect(engine.projection).toBe("orthographic");
    expect(prefs.projection).toBe("perspective");
    // The region view is orthographic as well; only the world map honours the choice.
    engine.navigate({ scene: "district", regionId: "r" });
    await runUntilIdle(engine);
    expect(engine.projection).toBe("orthographic");
    engine.setProjection("perspective");
    expect(engine.projection).toBe("orthographic");
    engine.navigate({ scene: "world" });
    await runUntilIdle(engine);
    expect(engine.projection).toBe("perspective");
    expect(cameraChanges.at(-1)).toBe(engine.rig.perspective);
    engine.dispose();
  });

  it("ignores a stored perspective projection when the region view is the first scene", () => {
    const storage = memoryStorage();
    storage.setItem(CAMERA_PREFS_KEY, JSON.stringify({ version: 2, projection: "perspective", scenes: {} }));
    const prefs = new CameraPrefsStore(storage, 0, (fn) => (fn(), 0), () => undefined);
    const engine = new Engine({
      scene: new Scene(),
      domElement: document.createElement("div"),
      invalidate: () => undefined,
      assets: new AssetLoader({ fetchBytes: async () => new ArrayBuffer(0), parse: async () => ({ scene: new Group() }) }),
      factories: {
        world: () => { throw new Error("unused"); },
        district: () => ({ id: "district", root: new Group(), bounds: bounds(80), mount: () => undefined, update: () => false, dispose: () => undefined }),
        hall: () => { throw new Error("unused"); },
      },
      prefs,
    });
    engine.navigate({ scene: "district", regionId: "r" });
    expect(engine.projection).toBe("orthographic");
    engine.dispose();
  });

  it("ignores a stored perspective projection when the hall is the first scene", () => {
    const storage = memoryStorage();
    storage.setItem(CAMERA_PREFS_KEY, JSON.stringify({ version: 2, projection: "perspective", scenes: {} }));
    const prefs = new CameraPrefsStore(storage, 0, (fn) => (fn(), 0), () => undefined);
    const engine = new Engine({
      scene: new Scene(),
      domElement: document.createElement("div"),
      invalidate: () => undefined,
      assets: new AssetLoader({ fetchBytes: async () => new ArrayBuffer(0), parse: async () => ({ scene: new Group() }) }),
      factories: {
        world: () => { throw new Error("unused"); },
        district: () => { throw new Error("unused"); },
        hall: () => ({ id: "hall", root: new Group(), bounds: bounds(30), mount: () => undefined, update: () => false, dispose: () => undefined }),
      },
      prefs,
    });
    engine.navigate({ scene: "hall", datacenterId: "dc" });
    expect(engine.projection).toBe("orthographic");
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

  it("forwards a right click as cancel", () => {
    const { engine } = setup();
    const element = (engine as unknown as { options: { domElement: HTMLElement } }).options.domElement;
    let cancelled = 0;
    engine.cancel.subscribe(() => (cancelled += 1));
    engine.navigate({ scene: "world" });
    for (const type of ["pointerdown", "pointerup"]) {
      const e = new MouseEvent(type, { button: 2, clientX: 400, clientY: 300, bubbles: true }) as unknown as Record<string, unknown>;
      e.pointerId = 1;
      e.pointerType = "mouse";
      element.dispatchEvent(e as unknown as Event);
    }
    expect(cancelled).toBe(1);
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
  describe("zoom-out exit from the hall", () => {
    function wheelOut(element: HTMLElement, deltaY = 100) {
      element.dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: 400, clientY: 300, cancelable: true }));
    }

    function hallSetup() {
      const navigated: SceneRoute[] = [];
      const clock = { t: 10_000 };
      const progress: number[] = [];
      const ctx = setup({ navigate: (r) => navigated.push(r), now: () => clock.t, onZoomOutProgress: (p) => progress.push(p) });
      ctx.engine.navigate({ scene: "hall", datacenterId: "dc-1" });
      clock.t += 5000; // past the arrival lockout
      // Zoom all the way out first.
      for (let i = 0; i < 40; i++) wheelOut(ctx.element, 300);
      expect(ctx.engine.rig.atFurthestZoom).toBe(true);
      clock.t += 2000; // the streak while zooming to the limit is long forgotten
      return { ...ctx, navigated, clock, progress };
    }

    it("a normal zoom-out that just reaches the limit does not leave the hall", () => {
      const { engine, navigated, clock } = hallSetup();
      for (let i = 0; i < 5; i++) {
        clock.t += 100;
        engine.frame(0.016);
      }
      expect(navigated).toEqual([]);
      engine.dispose();
    });

    it("a single wheel tick at the limit does not navigate", () => {
      const { engine, element, navigated, clock } = hallSetup();
      wheelOut(element, 100);
      clock.t += 1000;
      engine.frame(0.016);
      expect(navigated).toEqual([]);
      engine.dispose();
    });

    it("keeps zooming out at the limit → navigates once to the datacenter's region", () => {
      const { engine, element, navigated, clock, progress } = hallSetup();
      for (let i = 0; i < 20; i++) {
        wheelOut(element, 100);
        clock.t += 60;
        engine.frame(0.016);
      }
      expect(navigated).toEqual([{ scene: "district", regionId: "r1" }]);
      expect(Math.max(...progress)).toBeGreaterThan(0.5); // the hint followed the overshoot
      engine.dispose();
    });

    it("zooming back in resets the streak", () => {
      const { engine, element, navigated, clock } = hallSetup();
      for (let i = 0; i < 4; i++) {
        wheelOut(element, 100);
        clock.t += 60;
      }
      wheelOut(element, -100); // zoom in
      for (let i = 0; i < 4; i++) {
        wheelOut(element, 100);
        clock.t += 60;
      }
      clock.t += 1000;
      engine.frame(0.016);
      expect(navigated).toEqual([]);
      engine.dispose();
    });

    it("the tail of the zoom-out that left the hall does not zoom the region view it arrives in (the lot framing survives it)", async () => {
      const arrivals: SceneFocus[] = [];
      const clock = { t: 10_000 };
      const { engine, element } = setup({
        now: () => clock.t,
        districtFocus: () => {
          const focus = { x: 30, z: -50, fit: { halfWidth: 20, halfHeight: 15 } };
          arrivals.push(focus);
          return focus;
        },
      });
      engine.navigate({ scene: "hall", datacenterId: "dc-1" });
      clock.t += 5000;
      engine.navigate({ scene: "district", regionId: "r1" });
      for (let i = 0; i < 200 && (engine.isTransitioning || engine.controller.activeId !== "district"); i++) {
        clock.t += 16;
        engine.frame(0.016);
        await Promise.resolve();
      }
      expect(engine.controller.activeId).toBe("district");
      const framed = engine.rig.distanceGoal;
      expect(engine.rig.getState().target).toEqual([30, -50]);
      // Momentum of the same gesture keeps arriving for a while: ignored.
      for (let i = 0; i < 5; i++) {
        clock.t += 100;
        wheelOut(element, 100);
      }
      expect(engine.rig.distanceGoal).toBe(framed);
      // A new gesture after the settle window zooms normally.
      clock.t += 2000;
      wheelOut(element, 100);
      expect(engine.rig.distanceGoal).toBeGreaterThan(framed);
      engine.dispose();
    });

    it("does not exit from scenes without a parent (world, region) and does not bounce on arrival", () => {
      const { engine, element, navigated, clock } = hallSetup();
      engine.navigate({ scene: "district", regionId: "r1" });
      // Complete the transition so the district is active.
      for (let i = 0; i < 400; i++) {
        clock.t += 16;
        engine.frame(0.016);
      }
      expect(engine.route).toEqual({ scene: "district", regionId: "r1" });
      for (let i = 0; i < 40; i++) {
        wheelOut(element, 600);
        clock.t += 60;
        engine.frame(0.016);
      }
      expect(navigated).toEqual([]);
      engine.dispose();
    });
  });
});
