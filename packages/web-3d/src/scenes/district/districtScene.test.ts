import { PerspectiveCamera } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reduce, type GameState, type RegionId } from "@datacenter-tycoon/game-logic";
import { createEmitter, type ScreenSelectEvent } from "../../engine/inputEvents";
import type { SceneContext } from "../../engine/sceneModule";
import { projectRenderModel } from "../../model";
import type { RenderModel } from "../../model/types";
import { buildDatacenter, createTestGame, dcId } from "../../testing/gameStates";
import { createDistrictScene, districtFocus } from "./districtScene";
import { onBuildDatacenterRequest } from "./districtEvents";
import { planInfrastructureLinks } from "./infrastructureLinks";
import { districtQuality } from "./quality";
import { LOW_TIER_NO_CAST_GROUPS } from "./terrain";

function gameWithCampuses(): { state: GameState; regionId: RegionId } {
  let state = createTestGame();
  const regionId = state.map.regions[0]!.id;
  state = buildDatacenter(state, "dc-1", "hyperscale", regionId);
  state = buildDatacenter(state, "dc-2", "hyperscale", regionId);
  state = buildDatacenter(state, "dc-3", "garage", regionId);
  state = reduce(state, { type: "FabricLink", sourceDcId: dcId("dc-1"), targetDcId: dcId("dc-2") });
  return { state, regionId };
}

function makeContext() {
  const select = createEmitter<ScreenSelectEvent>();
  const camera = new PerspectiveCamera(30, 1.5, 1, 2000);
  const navigate = vi.fn();
  const ctx: SceneContext = {
    sceneId: "district",
    assets: {} as never,
    invalidate: vi.fn(),
    select,
    getCamera: () => camera,
    navigate,
  };
  return { ctx, select, camera, navigate };
}

function lookDownAt(camera: PerspectiveCamera, x: number, z: number, height = 120): void {
  camera.position.set(x, height, z + 0.01);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld(true);
}

function mounted(model: RenderModel, regionId: string, now = () => 0) {
  const scene = createDistrictScene({ now });
  const c = makeContext();
  scene.mount(c.ctx, { scene: "district", regionId });
  scene.update(model, 0.016);
  return { scene, ...c };
}

afterEach(() => districtQuality.set("normal"));

describe("district scene", () => {
  const { state, regionId } = gameWithCampuses();
  const model = projectRenderModel(state);

  it("places every datacenter of the region on its own lot and builds one campus per lot", () => {
    const { scene } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    expect(layout.lots.map((l) => l.datacenterId)).toEqual(["dc-1", "dc-2", "dc-3"]);
    expect(new Set(layout.lots.map((l) => l.slotIndex)).size).toBe(3);
    const campusGroup = scene.root.getObjectByName("campuses")!;
    expect(campusGroup.children.map((c) => c.name).sort()).toEqual(["campus-dc-1", "campus-dc-2", "campus-dc-3"]);
    for (const lot of layout.lots) {
      const g = campusGroup.getObjectByName(`campus-${lot.datacenterId}`)!;
      expect(g.position.x).toBeCloseTo(lot.origin.x);
      expect(g.position.z).toBeCloseTo(lot.origin.z);
    }
    scene.dispose();
  });

  it("is deterministic per game seed and region (same terrain object counts on a reload)", () => {
    const a = mounted(model, regionId);
    const b = mounted(projectRenderModel(state), regionId);
    expect(b.scene.getDistrict()!.signature).toBe(a.scene.getDistrict()!.signature);
    expect(b.scene.getLayout()!.lots.map((l) => [l.datacenterId, l.slotIndex])).toEqual(a.scene.getLayout()!.lots.map((l) => [l.datacenterId, l.slotIndex]));
    a.scene.dispose();
    b.scene.dispose();
  });

  it("draws exactly the fibre and power links the canonical views describe", () => {
    const { scene } = mounted(model, regionId);
    const region = model.regions.get(regionId)!;
    expect(region.fabric.active).toBe(true);
    const buildings = new Map([...model.buildings].map(([id, b]) => [String(id), b]));
    const links = planInfrastructureLinks(scene.getDistrict()!, scene.getLayout()!, buildings, region.fabric);
    const members = new Set(region.fabric.memberDcIds.map(String));
    expect(members).toEqual(new Set(["dc-1", "dc-2"]));
    expect(links.fiberLinks.filter((l) => l.kind === "datacenter").map((l) => [l.from, l.to])).toEqual([["dc-1", "dc-2"]]);
    expect(links.fiberLinks.every((l) => members.has(l.from))).toBe(true);
    expect(links.powerFeeds.map((f) => f.datacenterId)).toEqual(["dc-1", "dc-2", "dc-3"]);
    const linkRoot = scene.root.getObjectByName("links")!;
    expect(linkRoot.getObjectByName("fiber-conduits")).toBeTruthy();
    expect(linkRoot.getObjectByName("power-wires")).toBeTruthy();
    scene.dispose();
  });

  it("resolves a screen point to the datacenter campus or the free build lot (clicks are routed by src/interaction)", () => {
    const { scene, camera } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    const lot = layout.lots[2]!;
    lookDownAt(camera, lot.origin.x, lot.origin.z);
    expect(scene.pick(0, 0, camera)).toEqual({ kind: "datacenter", datacenterId: "dc-3" });

    lookDownAt(camera, layout.available.center.x, layout.available.center.z);
    expect(scene.pick(0, 0, camera)).toEqual({ kind: "buildLot", regionId });
    scene.dispose();
  });

  it("does not handle selection itself any more: the scene never navigates on a select event", () => {
    const { scene, select, camera, navigate } = mounted(model, regionId);
    const lot = scene.getLayout()!.lots[0]!;
    lookDownAt(camera, lot.origin.x, lot.origin.z);
    select.emit({ clientX: 0, clientY: 0, ndcX: 0, ndcY: 0, pointerType: "mouse", clickCount: 1 });
    expect(navigate).not.toHaveBeenCalled();
    scene.dispose();
  });

  it("fits the camera bounds to the district and moves a lot only when its datacenter changes", () => {
    const { scene } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    expect(scene.bounds.maxX).toBeGreaterThan(layout.extent.maxX);
    expect(scene.bounds.minZ).toBeLessThan(layout.extent.minZ);
    const campus = scene.root.getObjectByName("campus-dc-1");
    scene.update(projectRenderModel(state, model), 0.016);
    expect(scene.root.getObjectByName("campus-dc-1")).toBe(campus);
    scene.dispose();
  });
});

describe("district camera focus", () => {
  it("frames the middle of the datacenter lots, and the free build lot while there are none", () => {
    const { state, regionId } = gameWithCampuses();
    const withLots = mounted(projectRenderModel(state), regionId);
    const layout = withLots.scene.getLayout()!;
    const focus = withLots.scene.focus()!;
    const xs = layout.lots.flatMap((lot) => [lot.rect.minX, lot.rect.maxX]);
    const zs = layout.lots.flatMap((lot) => [lot.rect.minZ, lot.rect.maxZ]);
    const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    if (spread <= 110) {
      expect(focus.x).toBeCloseTo((Math.min(...xs) + Math.max(...xs)) / 2, 6);
    } else {
      // spread-out campuses: starts on a lot's centre rather than the empty land between them
      const onLot = layout.lots.some(
        (lot) => focus.x >= lot.rect.minX && focus.x <= lot.rect.maxX && focus.z >= lot.rect.minZ && focus.z <= lot.rect.maxZ,
      );
      expect(onLot).toBe(true);
    }
    withLots.scene.dispose();

    const empty = mounted(projectRenderModel(createTestGame()), regionId);
    expect(empty.scene.getLayout()!.lots).toHaveLength(0);
    expect(empty.scene.focus()).toEqual({ x: empty.scene.getLayout()!.available.center.x, z: empty.scene.getLayout()!.available.center.z });
    expect(districtFocus(empty.scene.getLayout()!)).toEqual(empty.scene.focus());
    empty.scene.dispose();
  });

  it("starts on the lot nearest the middle when the campuses are too far apart for one view", () => {
    const rect = (x: number, z: number) => ({ minX: x - 20, maxX: x + 20, minZ: z - 20, maxZ: z + 20 });
    const layout = {
      lots: [{ rect: rect(0, 0) }, { rect: rect(150, 10) }, { rect: rect(400, 0) }],
      available: { center: { x: 0, z: 0 } },
    } as unknown as Parameters<typeof districtFocus>[0];
    expect(districtFocus(layout)).toEqual({ x: 150, z: 10 });
    const near = { lots: [{ rect: rect(0, 0) }, { rect: rect(60, 0) }], available: { center: { x: 0, z: 0 } } } as unknown as Parameters<typeof districtFocus>[0];
    expect(districtFocus(near)).toEqual({ x: 30, z: 0 });
  });

  it("has no focus before the first model update", () => {
    const scene = createDistrictScene();
    expect(scene.focus()).toBeNull();
    scene.dispose();
  });
});

describe("ambient life (#133)", () => {
  const { state, regionId } = gameWithCampuses();
  const running = projectRenderModel(state);
  const paused: RenderModel = { ...running, game: { speed: 0, paused: true } };
  const play: RenderModel = { ...running, game: { speed: 1, paused: false } };

  it("animates only while the game runs, the camera sees it and quality is not low", () => {
    let t = 0;
    const { scene, camera } = mounted(play, regionId, () => (t += 16));
    const district = scene.getDistrict()!;
    expect(district).toBeTruthy();
    const { traffic, steam } = scene.getAmbient();
    expect(traffic?.count).toBeGreaterThanOrEqual(40);
    expect(steam?.count).toBeGreaterThan(0);
    lookDownAt(camera, 0, 0, 200);
    expect(scene.frame!(0.016)).toBe(true);

    scene.update(paused, 0.016);
    expect(scene.frame!(0.016)).toBe(false);
    const frozen = traffic!.meshes[0]!.material;
    expect((frozen as { name: string }).name).toBe("traffic");

    scene.update(play, 0.016);
    expect(scene.frame!(0.016)).toBe(true);
    districtQuality.set("low");
    expect(scene.frame!(0.016)).toBe(false);
    expect(scene.root.getObjectByName("ambient")!.visible).toBe(false);
    districtQuality.set("normal");
    expect(scene.frame!(0.016)).toBe(true);
    scene.dispose();
  });

  it("skips ambient work when nothing animated is on screen", () => {
    const { scene, camera } = mounted(play, regionId, () => 0);
    lookDownAt(camera, 5000, 5000, 60); // far outside the district
    expect(scene.frame!(0.016)).toBe(false);
    const { traffic, steam } = scene.getAmbient();
    expect(traffic!.group.visible).toBe(false);
    expect(steam!.mesh.visible).toBe(false);
    lookDownAt(camera, 0, 0, 300);
    expect(scene.frame!(0.016)).toBe(true);
    scene.dispose();
  });

  it("freezes the shader clock while paused", () => {
    let t = 0;
    const { scene, camera } = mounted(play, regionId, () => (t += 50));
    lookDownAt(camera, 0, 0, 450); // the whole district, so the steam is in view
    scene.frame!(0.05);
    scene.frame!(0.05);
    const time = (): number => {
      const mesh = scene.getAmbient().steam!.mesh;
      return (mesh.material as unknown as { uniforms: { uTime: { value: number } } }).uniforms.uTime.value;
    };
    const before = time();
    expect(before).toBeGreaterThan(0);
    scene.update(paused, 0.016);
    scene.frame!(0.05);
    scene.frame!(0.05);
    expect(time()).toBe(before);
    scene.dispose();
  });
});

describe("low-tier shadow budget (#156)", () => {
  const { state, regionId } = gameWithCampuses();
  const model = projectRenderModel(state);
  const casts = (scene: ReturnType<typeof mounted>["scene"], name: string) =>
    (scene.root.getObjectByName(name)!.userData.look as { cast?: boolean } | undefined)?.cast;

  it("stops trees, roads and city buildings casting on the low tier, and restores them when the tier rises", () => {
    districtQuality.set("low");
    const { scene } = mounted(model, regionId);
    for (const name of LOW_TIER_NO_CAST_GROUPS) expect(casts(scene, name)).toBe(false);
    districtQuality.set("normal");
    for (const name of LOW_TIER_NO_CAST_GROUPS) expect(casts(scene, name)).toBeUndefined();
    scene.dispose();
  });

  it("leaves the campuses casting shadows on every tier", () => {
    districtQuality.set("low");
    const { scene } = mounted(model, regionId);
    expect(scene.root.getObjectByName("campuses")!.userData.look).toBeUndefined();
    scene.dispose();
  });
});
