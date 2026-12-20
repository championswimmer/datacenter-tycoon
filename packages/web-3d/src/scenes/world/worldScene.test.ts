import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, PerspectiveCamera } from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REGION_CATALOG, type RegionId } from "@datacenter-tycoon/game-logic";
import type { SceneContext } from "../../engine/sceneModule";
import { projectRenderModel } from "../../model/renderModel";
import { swatchUv } from "../../render/palette";
import { buildDatacenter, createTestGame } from "../../testing/gameStates";
import { pctToWorld } from "./mapProjection";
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
