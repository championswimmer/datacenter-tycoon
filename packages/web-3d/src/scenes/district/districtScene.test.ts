import { Box3, PerspectiveCamera, Vector3, type Mesh } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reduce, regionGridRoads, type GameState, type RegionId } from "@datacenter-tycoon/game-logic";
import { CameraRig } from "../../engine/cameraRig";
import { createEmitter, type ScreenSelectEvent } from "../../engine/inputEvents";
import type { SceneContext } from "../../engine/sceneModule";
import { projectRenderModel } from "../../model";
import type { RenderModel } from "../../model/types";
import { createInteractionStore } from "../../interaction/interactionStore";
import { routePick } from "../../interaction/routePick";
import { buildDatacenter, createTestGame, dcId } from "../../testing/gameStates";
import { buildAvailableMarker, buildYards } from "./campus";
import { lotReservedRect } from "./districtLayout";
import { DISTRICT_MARGIN, LOT_PITCH } from "./districtGenerator";
import { createDistrictScene, districtFocus, districtGridFit } from "./districtScene";
import { onBuildDatacenterRequest, requestBuildDatacenter } from "./districtEvents";
import { infrastructureAnchors } from "./infraProps";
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

  it("places every datacenter of the region on its persisted lotId and builds one campus per lot", () => {
    const { scene } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    expect(layout.lots.map((l) => l.datacenterId)).toEqual(["dc-1", "dc-2", "dc-3"]);
    expect(layout.lots.map((l) => l.lotId)).toEqual(state.datacenters.map((d) => d.lotId));
    expect(new Set(layout.lots.map((l) => l.lotId)).size).toBe(3);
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
    expect(b.scene.getLayout()!.lots.map((l) => [l.datacenterId, l.lotId])).toEqual(a.scene.getLayout()!.lots.map((l) => [l.datacenterId, l.lotId]));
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

  it("resolves a screen point to the datacenter campus, a free lot (with its lot id) or an infrastructure lot", () => {
    const { scene, camera } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    const lot = layout.lots[2]!;
    lookDownAt(camera, lot.origin.x, lot.origin.z);
    expect(scene.pick(0, 0, camera)).toEqual({ kind: "datacenter", datacenterId: "dc-3" });

    lookDownAt(camera, layout.available!.center.x, layout.available!.center.z);
    expect(scene.pick(0, 0, camera)).toEqual({ kind: "buildLot", regionId, lotId: layout.available!.lotId });
    // Every free lot is a target, not only the default one.
    const last = layout.freeLots[layout.freeLots.length - 1]!;
    lookDownAt(camera, last.center.x, last.center.z);
    expect(scene.pick(0, 0, camera)).toEqual({ kind: "buildLot", regionId, lotId: last.lotId });
    for (const site of layout.infrastructure) {
      lookDownAt(camera, site.center.x, site.center.z);
      expect(scene.pick(0, 0, camera)).toEqual({ kind: "infrastructure", regionId, lotId: site.lotId, infrastructureKind: site.kind });
    }
    scene.dispose();
  });

  it("a click on a free lot asks to build on THAT lot (and a click on infrastructure builds nothing)", () => {
    const { scene, camera } = mounted(model, regionId);
    const layout = scene.getLayout()!;
    const requests: [string, string | undefined][] = [];
    const off = onBuildDatacenterRequest((id, lotId) => requests.push([id, lotId]));
    const store = createInteractionStore();
    const actions = { navigate: vi.fn(), requestBuild: requestBuildDatacenter, openUtility: vi.fn() };
    const clickAt = (x: number, z: number): void => {
      lookDownAt(camera, x, z);
      routePick(scene.pick(0, 0, camera), "district", store.get(), store, actions);
    };
    const target = layout.freeLots[layout.freeLots.length - 1]!;
    clickAt(target.center.x, target.center.z);
    clickAt(layout.freeLots[1]!.center.x, layout.freeLots[1]!.center.z);
    expect(requests).toEqual([[regionId, target.lotId], [regionId, layout.freeLots[1]!.lotId]]);
    const infra = layout.infrastructure[0]!;
    clickAt(infra.center.x, infra.center.z);
    expect(requests).toHaveLength(2);
    expect(actions.navigate).not.toHaveBeenCalled();
    off();
    scene.dispose();
  });

  it("draws each datacenter on its lot, the infrastructure lots as props, and a road on every grid line", () => {
    const { scene } = mounted(model, regionId);
    const district = scene.getDistrict()!;
    const layout = scene.getLayout()!;
    for (const dc of state.datacenters) {
      const site = district.lots.find((l) => l.id === dc.lotId)!;
      const campus = scene.root.getObjectByName(`campus-${dc.id}`)!;
      expect(campus.position.x).toBeGreaterThan(site.world.minX);
      expect(campus.position.x).toBeLessThan(site.world.maxX);
      expect(campus.position.z).toBeGreaterThan(site.world.minZ);
      expect(campus.position.z).toBeLessThan(site.world.maxZ);
    }
    // One merged mesh holds every infrastructure prop; the region has one of each kind its grid lists.
    const infra = scene.root.getObjectByName("infrastructure-lots") as Mesh;
    expect(infra.geometry.getAttribute("position").count).toBeGreaterThan(2000);
    expect(layout.infrastructure.map((s) => s.kind).sort()).toEqual(
      model.regions.get(regionId)!.grid.lots.filter((l) => l.kind !== "buildable").map((l) => l.kind).sort(),
    );
    for (const site of layout.infrastructure) {
      const box = new Box3().setFromObject(infra);
      expect(box.intersectsBox(new Box3(new Vector3(site.rect.minX, 0, site.rect.minZ), new Vector3(site.rect.maxX, 40, site.rect.maxZ)))).toBe(true);
    }
    // Roads: the instanced road tiles cover exactly the tiles of every grid line.
    const grid = model.regions.get(regionId)!.grid;
    const lineCells = new Set<string>();
    for (const seg of regionGridRoads(grid)) {
      const horizontal = seg.orientation === "horizontal";
      const from = DISTRICT_MARGIN + seg.from * (horizontal ? LOT_PITCH.w : LOT_PITCH.h);
      const to = DISTRICT_MARGIN + seg.to * (horizontal ? LOT_PITCH.w : LOT_PITCH.h);
      const line = DISTRICT_MARGIN + seg.position * (horizontal ? LOT_PITCH.h : LOT_PITCH.w);
      for (let i = from; i <= to; i += 1) lineCells.add(horizontal ? `${i},${line}` : `${line},${i}`);
    }
    const counts = scene.root.getObjectByName("district-roads")!.userData.counts as Record<string, number>;
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(lineCells.size);
    expect(district.roadLines).toHaveLength(grid.rows + 1 + grid.cols + 1);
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

describe("campus yards and the build marker", () => {
  const { state, regionId } = gameWithCampuses();

  it("gives every datacenter a plot: the car park and driveway stay in the lot, off the ground the campus reserves, and reach the road", () => {
    const { scene } = mounted(projectRenderModel(state), regionId);
    const layout = scene.getLayout()!;
    const seed = scene.getDistrict()!.seed;
    expect(new Set(layout.lots.map((l) => l.style))).toEqual(new Set(["garage", "hyperscale"]));
    for (const lot of layout.lots) {
      const yard = buildYards([lot], seed);
      const slab = yard.getObjectByName("yard-parking") as Mesh | undefined;
      const reserved = lotReservedRect(lot.style, lot.origin);
      if (!slab) {
        // A hyperscale campus reserves nearly the whole lot: nothing to add, and no hedge round a plot that is the lot.
        expect(reserved.maxX - reserved.minX).toBeGreaterThan((lot.rect.maxX - lot.rect.minX) * 0.9);
        continue;
      }
      slab.geometry.computeBoundingBox();
      const box = slab.geometry.boundingBox!;
      // Inside the lot, apart from the kerb ramp that runs into the road tile in front of it.
      expect(box.min.x).toBeGreaterThanOrEqual(lot.rect.minX);
      expect(box.max.x).toBeLessThanOrEqual(lot.rect.maxX);
      expect(box.min.z).toBeGreaterThanOrEqual(lot.rect.minZ);
      expect(box.max.z).toBeGreaterThan(lot.rect.maxZ - 0.5);
      expect(box.max.z).toBeLessThanOrEqual(lot.rect.maxZ + 1);
      // Paint sits above the asphalt, and the ramp tops out at road level: nothing floats or sinks.
      expect(box.min.y).toBeGreaterThanOrEqual(-0.5);
      expect(box.max.y).toBeLessThan(1.2);
      // The hedge is the only part of the yard that wraps the reserved ground, and keeps clear of it.
      const position = slab.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) {
        const x = position.getX(i);
        const z = position.getZ(i);
        const inside = x > reserved.minX + 0.01 && x < reserved.maxX - 0.01 && z > reserved.minZ + 0.01 && z < reserved.maxZ - 0.01;
        expect(inside, `vertex ${x.toFixed(1)},${z.toFixed(1)} inside the reserved ground of ${lot.datacenterId}`).toBe(false);
      }
    }
    scene.dispose();
  });

  it("draws the BUILD HERE signpost big enough to read from the whole-grid view, standing inside the lot", () => {
    const { scene } = mounted(projectRenderModel(state), regionId);
    const available = scene.getLayout()!.available!;
    const marker = buildAvailableMarker(available);
    const box = new Box3().setFromObject(marker);
    expect(box.max.y).toBeGreaterThan(15);
    expect(box.min.x).toBeGreaterThanOrEqual(available.rect.minX);
    expect(box.max.x).toBeLessThanOrEqual(available.rect.maxX);
    expect(box.min.z).toBeGreaterThanOrEqual(available.rect.minZ);
    expect(box.max.z).toBeLessThanOrEqual(available.rect.maxZ);
    scene.dispose();
  });
});

describe("district camera focus", () => {
  const { state, regionId } = gameWithCampuses();

  /** A rig on a `width × height` screen, bounds from the scene, framed the way the engine frames a freshly shown district. */
  function framedRig(scene: ReturnType<typeof mounted>["scene"], width: number, height: number, arrival?: Parameters<typeof districtFocus>[1]) {
    const rig = new CameraRig(scene.bounds, "orthographic");
    rig.setViewport(width, height);
    rig.setBounds(scene.bounds, { reset: true, snap: true });
    const focus = scene.focus(arrival)!;
    rig.refreshBounds();
    rig.frame([focus.x, focus.z], focus.fit, { snap: true });
    return { rig, focus };
  }

  /** NDC of a ground point through the rig's camera. */
  function ndcOf(rig: CameraRig, x: number, z: number, y = 0): { x: number; y: number } {
    const v = new Vector3(x, y, z).project(rig.camera);
    return { x: v.x, y: v.y };
  }

  it("frames the whole lot grid by default: its centre, wherever the datacenters are, and none of it off screen", () => {
    const withLots = mounted(projectRenderModel(state), regionId);
    const layout = withLots.scene.getLayout()!;
    const focus = withLots.scene.focus()!;
    const grid = layout.lotGrid;
    expect(focus.x).toBeCloseTo((grid.minX + grid.maxX) / 2, 6);
    expect(focus.z).toBeCloseTo((grid.minZ + grid.maxZ) / 2, 6);
    expect(focus.fit).toEqual(districtGridFit(layout));
    // The same on a game with no datacenters at all.
    const empty = mounted(projectRenderModel(createTestGame()), regionId);
    expect(empty.scene.focus()).toEqual(withLots.scene.focus());
    expect(districtFocus(layout)).toEqual(focus);
    // Desktop and phones in portrait: every corner of the grid (and the tallest building on it) is inside the screen.
    for (const [width, height] of [[1440, 900], [1280, 800], [390, 844], [360, 640]] as const) {
      const { rig } = framedRig(withLots.scene, width, height);
      for (const [x, z] of [[grid.minX, grid.minZ], [grid.maxX, grid.minZ], [grid.minX, grid.maxZ], [grid.maxX, grid.maxZ]] as const) {
        for (const y of [0, 40]) {
          const ndc = ndcOf(rig, x, z, y);
          expect(Math.abs(ndc.x), `${width}x${height} x`).toBeLessThanOrEqual(1);
          expect(Math.abs(ndc.y), `${width}x${height} y`).toBeLessThanOrEqual(1);
        }
      }
      // ...and it is the furthest zoom-out: it is exactly the default view.
      expect(rig.atFurthestZoom).toBe(true);
      expect(rig.zoom).toBeCloseTo(1, 6);
    }
    withLots.scene.dispose();
    empty.scene.dispose();
  });

  it("zooms in to see one datacenter's detail and out to the whole grid, at any screen size", () => {
    const { scene } = mounted(projectRenderModel(state), regionId);
    const layout = scene.getLayout()!;
    const lot = layout.lots[0]!;
    for (const [width, height] of [[1440, 900], [390, 844], [360, 640]] as const) {
      const { rig } = framedRig(scene, width, height);
      const bounds = rig.resolvedBounds;
      // Close-up: the screen shows a few metres of ground. Far-out: the whole grid, so a hundred times more.
      const half = (distance: number) => Math.tan((30 * Math.PI) / 360) * distance;
      expect(half(bounds.minDistance)).toBeLessThan(10);
      expect(bounds.maxDistance / bounds.minDistance).toBeGreaterThan(30);
      // Zooming in toward a datacenter reaches a view where its whole lot is bigger than the screen.
      rig.setTarget([(lot.rect.minX + lot.rect.maxX) / 2, (lot.rect.minZ + lot.rect.maxZ) / 2], { snap: true });
      for (let i = 0; i < 80; i += 1) rig.zoomBy(1.2);
      expect(rig.distanceGoal).toBe(bounds.minDistance);
      // Zooming out again stops at the whole grid and recentres it.
      for (let i = 0; i < 120; i += 1) rig.zoomBy(1 / 1.2);
      expect(rig.atFurthestZoom).toBe(true);
      expect(rig.targetGoal[0]).toBeCloseTo((layout.extent.minX + layout.extent.maxX) / 2, 3);
      expect(rig.targetGoal[1]).toBeCloseTo((layout.extent.minZ + layout.extent.maxZ) / 2, 3);
    }
    scene.dispose();
  });

  it("lets the camera roam the whole town when zoomed in, and no further than the town", () => {
    const { scene } = mounted(projectRenderModel(state), regionId);
    const layout = scene.getLayout()!;
    const { rig } = framedRig(scene, 390, 844);
    for (const lot of layout.lots) {
      // Every datacenter's lot can be centred on a phone, however close to the edge of the region it is.
      const x = (lot.rect.minX + lot.rect.maxX) / 2;
      const z = (lot.rect.minZ + lot.rect.maxZ) / 2;
      rig.frame([x, z], scene.focus({ from: { scene: "hall", datacenterId: lot.datacenterId } })!.fit, { snap: true });
      expect(rig.targetGoal[0]).toBeCloseTo(x, 3);
      expect(rig.targetGoal[1]).toBeCloseTo(z, 3);
    }
    rig.setTarget([1e6, -1e6], { snap: true });
    expect(rig.targetGoal).toEqual([scene.bounds.maxX, scene.bounds.minZ]);
    expect(scene.bounds.maxX).toBeLessThanOrEqual(layout.extent.maxX + 10);
    scene.dispose();
  });

  it("arriving from a datacenter's hall frames the lot that datacenter stands on, and nothing else", () => {
    const { scene } = mounted(projectRenderModel(state), regionId);
    const layout = scene.getLayout()!;
    for (const lot of layout.lots) {
      const focus = scene.focus({ from: { scene: "hall", datacenterId: lot.datacenterId } })!;
      expect(focus.x).toBeCloseTo((lot.rect.minX + lot.rect.maxX) / 2, 6);
      expect(focus.z).toBeCloseTo((lot.rect.minZ + lot.rect.maxZ) / 2, 6);
      for (const [width, height] of [[1440, 900], [390, 844]] as const) {
        const { rig } = framedRig(scene, width, height, { from: { scene: "hall", datacenterId: lot.datacenterId } });
        // The whole lot is on screen, closer than the whole-grid view, and the camera is not stuck at its furthest zoom.
        for (const [x, z] of [[lot.rect.minX, lot.rect.minZ], [lot.rect.maxX, lot.rect.maxZ], [lot.rect.minX, lot.rect.maxZ], [lot.rect.maxX, lot.rect.minZ]] as const) {
          const ndc = ndcOf(rig, x, z);
          expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
        }
        expect(rig.zoom).toBeGreaterThan(2);
        expect(rig.atFurthestZoom).toBe(false);
      }
    }
    // Not from a hall in this region, or from somewhere else: the default whole-grid framing.
    const whole = scene.focus()!;
    expect(scene.focus({ from: null })).toEqual(whole);
    expect(scene.focus({ from: { scene: "world" } })).toEqual(whole);
    expect(scene.focus({ from: { scene: "hall", datacenterId: "dc-elsewhere" } })).toEqual(whole);
    expect(scene.focus({ from: { scene: "district", regionId: "r2" } })).toEqual(whole);
    scene.dispose();
  });

  it("frames the whole grid even when arriving from a hall while the scene is asked for the overview (a rack move needs every destination)", () => {
    let move = false;
    const scene = createDistrictScene({ overview: () => move });
    scene.mount(makeContext().ctx, { scene: "district", regionId });
    scene.update(projectRenderModel(state), 0.016);
    const lot = scene.getLayout()!.lots[0]!;
    const arrival = { from: { scene: "hall" as const, datacenterId: lot.datacenterId } };
    const lotFocus = scene.focus(arrival)!;
    move = true;
    expect(scene.focus(arrival)).toEqual(scene.focus()!);
    expect(scene.focus(arrival)).not.toEqual(lotFocus);
    scene.dispose();
  });

  describe("phone-sized lot tap targets", () => {
    /** Screen box (px) of one lot's ground rectangle through the rig's camera. */
    function lotBoxPx(rig: CameraRig, rect: { minX: number; maxX: number; minZ: number; maxZ: number }, width: number, height: number) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [x, z] of [[rect.minX, rect.minZ], [rect.maxX, rect.minZ], [rect.maxX, rect.maxZ], [rect.minX, rect.maxZ]] as const) {
        const ndc = ndcOf(rig, x, z);
        xs.push((ndc.x * 0.5 + 0.5) * width);
        ys.push((-ndc.y * 0.5 + 0.5) * height);
      }
      return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }

    it("opens on a zoom where a lot is at least 44 px on phones, still reaches the whole grid, and leaves desktops on the whole grid", () => {
      const { scene } = mounted(projectRenderModel(state), regionId);
      const layout = scene.getLayout()!;
      const lot = layout.freeLots[0]!.rect;
      for (const [width, height] of [[390, 844], [360, 640], [412, 915]] as const) {
        const focus = scene.focus({ from: null, viewport: { width, height } })!;
        expect(focus.fit).not.toEqual(districtGridFit(layout));
        const rig = new CameraRig(scene.bounds, "orthographic");
        rig.setViewport(width, height);
        rig.setBounds(scene.bounds, { reset: true, snap: true });
        rig.refreshBounds();
        rig.frame([focus.x, focus.z], focus.fit, { snap: true });
        const box = lotBoxPx(rig, lot, width, height);
        expect(Math.min(box.w, box.h), `${width}x${height}`).toBeGreaterThanOrEqual(43.5);
        expect(Math.min(box.w, box.h), `${width}x${height}`).toBeLessThan(48);
        // The default build lot is on screen, and one pinch-out later the whole grid is too.
        const centre = ndcOf(rig, layout.available!.center.x, layout.available!.center.z);
        expect(Math.abs(centre.x)).toBeLessThan(1);
        expect(Math.abs(centre.y)).toBeLessThan(1);
        rig.zoomBy(0.01);
        rig.update(10);
        expect(rig.atFurthestZoom).toBe(true);
      }
      for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768]] as const) {
        expect(scene.focus({ from: null, viewport: { width, height } })!.fit).toEqual(districtGridFit(layout));
      }
      scene.dispose();
    });

    it("keeps the whole grid on a phone while the scene is asked for the overview (a rack move)", () => {
      const scene = createDistrictScene({ overview: () => true });
      scene.mount(makeContext().ctx, { scene: "district", regionId });
      scene.update(projectRenderModel(state), 0.016);
      expect(scene.focus({ from: null, viewport: { width: 390, height: 844 } })!.fit).toEqual(districtGridFit(scene.getLayout()!));
      scene.dispose();
    });

    it("selects the campus when a phone tap lands on the meadow around it, and the nearest lot on a road; desktops stay exact", () => {
      const { scene } = mounted(projectRenderModel(state), regionId);
      const layout = scene.getLayout()!;
      const dc = layout.lots[0]!;
      const phone = { width: 390, height: 844 };
      const { rig } = framedRig(scene, phone.width, phone.height, { from: null, viewport: phone });
      const tap = (x: number, z: number, viewport?: { width: number; height: number }) => {
        const ndc = ndcOf(rig, x, z);
        return scene.pick(ndc.x, ndc.y, rig.camera, viewport);
      };
      // A corner of the campus's lot, far from its building: the exact boxes miss, the lot under the finger counts.
      const corner = { x: dc.rect.minX + 8, z: dc.rect.minZ + 8 };
      expect(tap(corner.x, corner.z)).toBeNull();
      expect(tap(corner.x, corner.z, phone)).toEqual({ kind: "datacenter", datacenterId: dc.datacenterId });
      // On the road between two lots: the nearest lot's box (grown to 44 px) takes it.
      const free = layout.freeLots[0]!;
      const road = tap(free.rect.maxX + 3, (free.rect.minZ + free.rect.maxZ) / 2, phone);
      expect(road).not.toBeNull();
      // Outside the grid nothing is forgiven.
      expect(tap(layout.lotGrid.maxX + 200, layout.lotGrid.maxZ + 200, phone)).toBeNull();
      // A desktop-sized screen (lots well over 44 px): picking stays exact, forgiveness off.
      const desk = { width: 1440, height: 900 };
      const wide = framedRig(scene, desk.width, desk.height).rig;
      const ndc = new Vector3(corner.x, 0, corner.z).project(wide.camera);
      expect(scene.pick(ndc.x, ndc.y, wide.camera, desk)).toBeNull();
      scene.dispose();
    });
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
    const stack = infrastructureAnchors(scene.getDistrict()!.lots.find((l) => l.kind === "power_station")!, scene.getDistrict()!.seed).stacks[0]!;
    lookDownAt(camera, stack.x, stack.z, 450); // the power station's stacks are in view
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

  it("draws flat road tiles on the low tier (the default view shows every tile) and rebuilds them when the tier crosses that line", () => {
    const triangles = (scene: ReturnType<typeof mounted>["scene"]) => {
      let total = 0;
      scene.root.getObjectByName("district-roads")!.traverse((o) => {
        const mesh = o as import("three").InstancedMesh;
        if (mesh.isInstancedMesh) total += (mesh.geometry.index!.count / 3) * mesh.count;
      });
      return total;
    };
    districtQuality.set("low");
    const { scene } = mounted(model, regionId);
    const flat = triangles(scene);
    const lowRoads = scene.root.getObjectByName("district-roads");
    districtQuality.set("normal");
    scene.update(model, 0.016); // the tier change asked for a rebuild on the next model update
    const full = triangles(scene);
    expect(scene.root.getObjectByName("district-roads")).not.toBe(lowRoads);
    expect(full).toBeGreaterThan(flat * 3);
    districtQuality.set("normal"); // no change: no rebuild
    const keep = scene.root.getObjectByName("district-roads");
    scene.update(model, 0.016);
    expect(scene.root.getObjectByName("district-roads")).toBe(keep);
    scene.dispose();
  });

  it("leaves the campuses casting shadows on every tier", () => {
    districtQuality.set("low");
    const { scene } = mounted(model, regionId);
    expect(scene.root.getObjectByName("campuses")!.userData.look).toBeUndefined();
    scene.dispose();
  });
});
