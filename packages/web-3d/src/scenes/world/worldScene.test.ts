import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, PerspectiveCamera, Vector3 } from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REGION_CATALOG, type RegionId } from "@datacenter-tycoon/game-logic";
import type { SceneContext } from "../../engine/sceneModule";
import { projectRenderModel } from "../../model/renderModel";
import { swatchUv } from "../../render/palette";
import { buildDatacenter, createTestGame } from "../../testing/gameStates";
import { pctToWorld } from "./mapProjection";
import { CameraRig } from "../../engine/cameraRig";
import { createWorldScene, WORLD_BOUNDS } from "./worldScene";
import { resetWorldUi, setWorldUi } from "./worldUiStore";

function landGltf(): GLTF {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([-100, 1, -50, 100, 1, -50, -100, 1, 50, 100, 1, 50]), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  const [u, v] = swatchUv("grass");
  g.setAttribute("uv", new BufferAttribute(new Float32Array([u, v, u, v, u, v, u, v]), 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  const scene = new Group();
  scene.add(new Mesh(g));
  return { scene } as unknown as GLTF;
}

function setup() {
  const camera = new PerspectiveCamera(30, 16 / 10, 1, 4000);
  camera.position.set(0, 220, 190);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const assets = {
    get: vi.fn(() => landGltf()),
    load: vi.fn(async () => landGltf()),
    preload: vi.fn(async () => []),
  };
  const ctx = {
    sceneId: "world",
    assets,
    invalidate: vi.fn(),
    getCamera: () => camera,
  } as unknown as SceneContext;
  const scene = createWorldScene({ glbUrl: "/models/test.glb" });
  const state = buildDatacenter(createTestGame(), "dc-1", "garage", "me_central" as RegionId);
  const model = projectRenderModel(state);
  return { scene, ctx, camera, assets, model };
}

afterEach(() => resetWorldUi());


describe("world scene (#123)", () => {
  it("builds one diorama, pin and hit volume per catalog region and loads the land", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const sites = scene.root.getObjectByName("sites")!;
    expect(sites.children.filter((c) => c.name.startsWith("site-"))).toHaveLength(Object.keys(REGION_CATALOG).length);
    expect(scene.root.getObjectByName("land")).toBeDefined();
    expect(scene.root.getObjectByName("ocean")).toBeDefined();
    expect(scene.root.getObjectByName("trees-oak") ?? scene.root.getObjectByName("trees-poplar")).toBeDefined();
    const plinths = sites.children.find((c) => (c as InstancedMesh).isInstancedMesh && (c as InstancedMesh).count === 8);
    expect(plinths).toBeDefined();
    expect(scene.bounds).toBe(WORLD_BOUNDS);
  });

  it("shows a marker for each owned datacenter in its region only", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const marked = scene.root.getObjectByName("site-me_central")!.getObjectByName("dc-markers");
    expect(marked).toBeDefined();
    expect(scene.root.getObjectByName("site-us_east")!.getObjectByName("dc-markers")).toBeUndefined();
  });

  it("anchors a label above every region site, Europe to the right of the Americas", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const ashburn = scene.getRegionAnchor("us_east")!;
    const dublin = scene.getRegionAnchor("eu_west")!;
    expect(dublin.x).toBeGreaterThan(ashburn.x);
    expect(ashburn.y).toBeGreaterThan(5);
    expect(scene.getRegionAnchor("nowhere")).toBeNull();
  });

  it("picks the region under a screen point via its hit volume, and nothing over the open ocean", () => {
    const { scene, ctx, camera, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const { x, z } = pctToWorld(61, 43); // Dubai
    const ndc = (px: number, py: number, pz: number): [number, number] => {
      const v = camera.position.clone().set(px, py, pz).project(camera);
      return [v.x, v.y];
    };
    const [nx, ny] = ndc(x, 4, z);
    expect(scene.pick!(nx, ny, camera)).toEqual({ kind: "region", regionId: "me_central" });
    const [ex, ey] = ndc(0, 0, 55);
    expect(scene.pick!(ex, ey, camera)).toBeNull();
  });

  it("forgives a tap beside a pin (minimum screen radius) and selects a region when its label is tapped", () => {
    const { scene, ctx, camera, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const viewport = { width: 800, height: 500 };
    const toPx = (x: number, y: number, z: number): { x: number; y: number } => {
      const v = new Vector3(x, y, z).project(camera);
      return { x: (v.x * 0.5 + 0.5) * viewport.width, y: (-v.y * 0.5 + 0.5) * viewport.height };
    };
    const toNdc = (p: { x: number; y: number }): [number, number] => [(p.x / viewport.width) * 2 - 1, -((p.y / viewport.height) * 2 - 1)];
    const { x, z } = pctToWorld(61, 43); // Dubai
    const pin = toPx(x, 2, z);

    // Well outside the hit cylinder's own footprint, inside the 28 px forgiveness radius around the pin.
    const beside = toNdc({ x: pin.x + 24, y: pin.y + 8 });
    expect(scene.pick!(beside[0], beside[1], camera)).toBeNull();
    expect(scene.pick!(beside[0], beside[1], camera, viewport)).toEqual({ kind: "region", regionId: "me_central" });

    // The label pill is drawn above the anchor: a tap on it (far from the pin) selects its region.
    const anchor = scene.getRegionAnchor("me_central")!;
    const labelPx = toPx(anchor.x, anchor.y, anchor.z);
    const onLabel = toNdc({ x: labelPx.x + 30, y: labelPx.y - 10 });
    expect(scene.pick!(onLabel[0], onLabel[1], camera, viewport)).toEqual({ kind: "region", regionId: "me_central" });

    // Open ocean still selects nothing.
    const ocean = toNdc(toPx(0, 0, 55));
    expect(scene.pick!(ocean[0], ocean[1], camera, viewport)).toBeNull();
  });

  it("extrudes platforms for the active overlay and keeps animating until they settle", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const group = scene.root.getObjectByName("site-eu_central")!;
    const flat = group.position.y;
    setWorldUi({ overlay: "taxRate" }); // Frankfurt has the highest tax rate in the catalogue
    let frames = 0;
    while (scene.frame?.(0.016) === true && frames < 400) frames += 1;
    expect(frames).toBeGreaterThan(0);
    expect(group.position.y).toBeGreaterThan(flat + 1.5);
    setWorldUi({ overlay: "none" });
    while (scene.frame?.(0.016) === true && frames < 800) frames += 1;
    expect(group.position.y).toBeCloseTo(flat, 3);
  });

  it("rings the regions a viewed contract allows (and the selected one)", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    const rings = (): number => {
      const mesh = scene.root.getObjectByName("sites")!.children.find((c) => (c as InstancedMesh).isInstancedMesh && (c as InstancedMesh).count !== 8 && (c as InstancedMesh).instanceMatrix.count === 20) as InstancedMesh;
      return mesh.count;
    };
    expect(rings()).toBe(0);
    setWorldUi({ highlightedRegionIds: ["eu_west", "eu_central"] });
    expect(rings()).toBe(2);
    setWorldUi({ selectedRegionId: "us_east" });
    expect(rings()).toBe(3);
    setWorldUi({ highlightedRegionIds: null, selectedRegionId: null });
    expect(rings()).toBe(0);
  });

  it("stops listening when unmounted and disposes cleanly", () => {
    const { scene, ctx, model } = setup();
    scene.mount(ctx, { scene: "world" });
    scene.update(model, 0.016);
    scene.unmount?.();
    setWorldUi({ overlay: "powerCost" });
    expect(() => scene.dispose()).not.toThrow();
  });

  it("preloads the world mesh under the world owner", async () => {
    const { scene, ctx, assets } = setup();
    await scene.preload?.(ctx, { scene: "world" });
    expect(assets.preload).toHaveBeenCalledWith("world", ["/models/test.glb"]);
  });
});

describe("world camera framing (north-up)", () => {
  const regions = Object.values(REGION_CATALOG).map((region) => ({ id: region.id as string, ...pctToWorld(region.coordinates.x, region.coordinates.y) }));
  const rigFor = (width: number, height: number): CameraRig => {
    const rig = new CameraRig(WORLD_BOUNDS);
    rig.setViewport(width, height);
    rig.setBounds(WORLD_BOUNDS, { reset: true, snap: true });
    return rig;
  };
  const screenOf = (rig: CameraRig, x: number, z: number, width: number, height: number) => {
    rig.camera.updateMatrixWorld();
    const v = new Vector3(x, 1.5, z).project(rig.camera);
    return { x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height };
  };

  it("is north-up and locked: yaw 0, so the world no longer looks diagonal", () => {
    expect(WORLD_BOUNDS.baseYawDeg).toBe(0);
    expect(WORLD_BOUNDS.yawLocked).toBe(true);
    const rig = rigFor(1280, 800);
    rig.rotateSteps(1);
    rig.update(1);
    expect(rig.yawDeg).toBe(0);
  });

  it.each([
    ["1280×800 desktop", 1280, 800, { left: 150, top: 60, bottom: 60 }],
    ["390×844 phone", 390, 844, { left: 0, top: 190, bottom: 130 }],
  ])("frames all eight regions on a %s screen, clear of the HUD", (_name, width, height, hud) => {
    const rig = rigFor(width, height);
    expect(regions).toHaveLength(8);
    for (const region of regions) {
      const p = screenOf(rig, region.x, region.z, width, height);
      expect(p.x, `${region.id} x`).toBeGreaterThan(hud.left + 12);
      expect(p.x, `${region.id} x`).toBeLessThan(width - 12);
      expect(p.y, `${region.id} y`).toBeGreaterThan(hud.top);
      expect(p.y, `${region.id} y`).toBeLessThan(height - hud.bottom);
    }
    expect(rig.getView().zoom).toBe(1);
  });

  it("the camera target stays on the map whatever the player drags or zooms", () => {
    const rig = rigFor(1280, 800);
    rig.panByPixels(-1e6, -1e6);
    rig.zoomBy(4);
    rig.panByDirection(1, 1, 1e6);
    rig.update(5);
    const [x, z] = rig.getState().target;
    expect(Math.abs(x)).toBeLessThanOrEqual(WORLD_BOUNDS.maxX);
    expect(Math.abs(z)).toBeLessThanOrEqual(WORLD_BOUNDS.maxZ);
    rig.zoomBy(1e-6);
    rig.update(5);
    expect(rig.getState().distance).toBeCloseTo(rig.resolvedBounds.maxDistance, 6);
    expect(rig.getState().target[0]).toBeCloseTo(0, 6);
    expect(rig.getState().target[1]).toBeCloseTo(0, 6);
  });
});
