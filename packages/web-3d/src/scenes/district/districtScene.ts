/**
 * The city district scene module (#129): a per-region campus view. Plain TypeScript behind the `SceneModule` contract.
 *
 *   terrain      generated once per (game seed, region)             (#130)
 *   campuses     one baked shell + attachments per datacenter lot   (#131)
 *   links        power network + fibre conduits                      (#132)
 *   ambient      GPU traffic + cooling-tower steam                   (#133)
 *
 * Everything gameplay-derived comes from the `RenderModel` (effective infrastructure, fabric members). The district
 * layout itself is cosmetic and never stored in `GameState`.
 */
import { Box3, Frustum, Group, Matrix4, Raycaster, Vector2, type Camera } from "three";
import { disposeObject3D } from "../../engine/disposal";
import type { SceneModule } from "../../engine/sceneModule";
import type { ScenePick } from "../../engine/scenePick";
import type { SceneBounds, SceneRoute } from "../../engine/types";
import type { RenderBuilding, RenderModel } from "../../model/types";
import { AnimationClock } from "../../sync/animationClock";
import { buildAvailableMarker, buildCampus, buildFreeSlots, buildOverflowGround } from "./campus";
import { districtWorldRect, generateDistrict, type District } from "./districtGenerator";
import { districtQuality, type DistrictQuality } from "./quality";
import { layoutDistrict, pickDistrict, type DatacenterLotInput, type DistrictLayout, type DistrictPick } from "./districtLayout";
import { linksSignature, planInfrastructureLinks, powerNetworkPolylines, type LinkBuilding } from "./infrastructureLinks";
import { buildFiberLinks, buildPowerNetwork } from "./linkMeshes";
import { createSteam, type Steam, type SteamEmitter } from "./steam";
import { buildTerrain, LOW_TIER_NO_CAST_GROUPS } from "./terrain";
import { createTraffic, findRoadLoops, planTraffic, type Traffic } from "./traffic";

export interface DistrictSceneOptions {
  /** Wall-clock source for the animation clock (tests). */
  now?: () => number;
}

export interface DistrictSceneModule extends SceneModule<RenderModel> {
  /** Current generated district / layout (after the first `update`). */
  getDistrict(): District | null;
  getLayout(): DistrictLayout | null;
  /** The camera's starting point (see `districtFocus`), null until the layout exists. */
  focus(): { x: number; z: number } | null;
  /** Resolve a screen point (NDC) to what is there; the same path a click takes. */
  pickAt(ndcX: number, ndcY: number, camera: Camera): DistrictPick | null;
  /** Same as `SceneModule.pick`, non-optional: the datacenter campus / "build here" lot under a screen point. */
  pick(ndcX: number, ndcY: number, camera: Camera): ScenePick | null;
  /** Ambient objects, for tests and debugging. */
  getAmbient(): { traffic: Traffic | null; steam: Steam | null; running: boolean };
}

/**
 * Where the district camera starts: the middle of the player's datacenter lots, or the free "build here" lot when there
 * are none yet. (The district origin is usually empty land: before this, the first view showed no campus at all.)
 */
export function districtFocus(layout: DistrictLayout): { x: number; z: number } {
  if (layout.lots.length === 0) return { x: layout.available.center.x, z: layout.available.center.z };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const lot of layout.lots) {
    minX = Math.min(minX, lot.rect.minX);
    maxX = Math.max(maxX, lot.rect.maxX);
    minZ = Math.min(minZ, lot.rect.minZ);
    maxZ = Math.max(maxZ, lot.rect.maxZ);
  }
  const centre = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  if (maxX - minX <= FOCUS_MAX_SPAN && maxZ - minZ <= FOCUS_MAX_SPAN) return centre;
  // Campuses too far apart for one default view: the middle of them is empty land, so start on the lot nearest to it.
  let best = layout.lots[0]!.rect;
  let bestDistance = Infinity;
  for (const lot of layout.lots) {
    const x = (lot.rect.minX + lot.rect.maxX) / 2;
    const z = (lot.rect.minZ + lot.rect.maxZ) / 2;
    const distance = Math.hypot(x - centre.x, z - centre.z);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = lot.rect;
    }
  }
  return { x: (best.minX + best.maxX) / 2, z: (best.minZ + best.maxZ) / 2 };
}

/** Widest spread of lots (world units) that the default district view still shows together. */
const FOCUS_MAX_SPAN = 110;

const DEFAULT_BOUNDS: SceneBounds = {
  minX: -220,
  maxX: 220,
  minZ: -200,
  maxZ: 200,
  minDistance: 25,
  maxDistance: 380,
  defaultDistance: 135,
};

/** `true` when `box` intersects the camera frustum. */
export function boxOnScreen(camera: Camera, box: Box3, frustum = new Frustum(), matrix = new Matrix4()): boolean {
  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(matrix);
  return frustum.intersectsBox(box);
}

const NEVER_TICKS = { get: () => 0, subscribe: () => () => undefined };

function lotInput(model: RenderModel, id: string): DatacenterLotInput | null {
  const dc = model.datacenters.get(id as never);
  if (!dc) return null;
  return { id: String(dc.id), specId: String(dc.specId), builtAtTick: dc.builtAtTick, grid: { rows: dc.grid.rows, positionsPerRow: dc.grid.positionsPerRow } };
}

export function createDistrictScene(options: DistrictSceneOptions = {}): DistrictSceneModule {
  const root = new Group();
  root.name = "district";
  const bounds: SceneBounds = { ...DEFAULT_BOUNDS };
  const clock = new AnimationClock({ source: NEVER_TICKS });
  const now = options.now ?? (() => performance.now());
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const frustum = new Frustum();
  const matrix = new Matrix4();

  let ctx: Parameters<SceneModule["mount"]>[0] | null = null;
  let regionId: string | null = null;
  let active = false;
  let builtKey = "";
  let district: District | null = null;
  let layout: DistrictLayout | null = null;
  let terrainGroup: Group | null = null;
  let terrainSteam: SteamEmitter[] = [];
  let traffic: Traffic | null = null;
  let steam: Steam | null = null;
  let steamSig = "";
  const ambient = new Group();
  ambient.name = "ambient";
  const campusRoot = new Group();
  campusRoot.name = "campuses";
  const markerRoot = new Group();
  markerRoot.name = "lot-markers";
  const linkRoot = new Group();
  linkRoot.name = "links";
  root.add(campusRoot, markerRoot, linkRoot, ambient);
  const campuses = new Map<string, { building: RenderBuilding; key: string; group: Group; steam: SteamEmitter[] }>();
  let markerSig = "";
  let linkSig = "";
  let unsubscribers: (() => void)[] = [];

  const clear = (group: Group): void => {
    for (const child of [...group.children]) disposeObject3D(child);
  };

  const resetContent = (): void => {
    if (terrainGroup) disposeObject3D(terrainGroup);
    terrainGroup = null;
    clear(campusRoot);
    clear(markerRoot);
    clear(linkRoot);
    traffic?.dispose();
    steam?.dispose();
    clear(ambient);
    traffic = null;
    steam = null;
    campuses.clear();
    markerSig = "";
    linkSig = "";
    steamSig = "";
    district = null;
    layout = null;
    builtKey = "";
  };

  const buildStatic = (model: RenderModel): void => {
    resetContent();
    district = generateDistrict(model.seed, regionId!);
    const terrain = buildTerrain(district);
    terrainGroup = terrain.group;
    terrainSteam = terrain.steam;
    applyTierShadows(districtQuality.get());
    root.add(terrainGroup);
    const plan = planTraffic(district.seed, findRoadLoops(district));
    if (plan.length) {
      traffic = createTraffic(plan);
      ambient.add(traffic.group);
    }
    builtKey = `${model.seed}:${regionId}`;
  };

  const syncCampuses = (model: RenderModel): void => {
    if (!layout) return;
    const wanted = new Set<string>();
    for (const lot of layout.lots) {
      const building = model.buildings.get(lot.datacenterId as never);
      if (!building) continue;
      wanted.add(lot.datacenterId);
      const key = `${lot.slotIndex}:${lot.origin.x.toFixed(2)}:${lot.origin.z.toFixed(2)}`;
      const existing = campuses.get(lot.datacenterId);
      if (existing && existing.building === building && existing.key === key) continue;
      if (existing) disposeObject3D(existing.group);
      const built = buildCampus(lot, building);
      campusRoot.add(built.group);
      campuses.set(lot.datacenterId, { building, key, group: built.group, steam: built.steam });
    }
    for (const [id, entry] of [...campuses]) {
      if (wanted.has(id)) continue;
      disposeObject3D(entry.group);
      campuses.delete(id);
    }
  };

  const syncMarkers = (): void => {
    if (!layout) return;
    const sig = `${layout.overflowRoads.length}:${layout.extent.maxZ.toFixed(1)}:${layout.available.slotIndex}:${layout.available.center.x.toFixed(1)}:${layout.freeSlots.map((s) => s.slotIndex).join(",")}`;
    if (sig === markerSig) return;
    markerSig = sig;
    clear(markerRoot);
    markerRoot.add(buildFreeSlots(layout.freeSlots.filter((s) => s.slotIndex !== layout!.available.slotIndex), district!.seed));
    markerRoot.add(buildAvailableMarker(layout.available));
    markerRoot.add(buildOverflowGround(layout.overflowRoads, layout.extent, districtWorldRect(district!).maxZ));
  };

  const syncLinks = (model: RenderModel): void => {
    if (!layout || !district) return;
    const buildings = new Map<string, LinkBuilding>();
    for (const lot of layout.lots) {
      const b = model.buildings.get(lot.datacenterId as never);
      if (b) buildings.set(lot.datacenterId, b);
    }
    const region = model.regions.get(regionId as never);
    const links = planInfrastructureLinks(district, layout, buildings, region?.fabric ?? { active: false, memberDcIds: [] });
    const sig = linksSignature(links);
    if (sig === linkSig) return;
    linkSig = sig;
    clear(linkRoot);
    linkRoot.add(buildPowerNetwork(powerNetworkPolylines(district, links.powerFeeds)));
    linkRoot.add(buildFiberLinks(links.fiberLinks));
  };

  const syncSteam = (): void => {
    const emitters: SteamEmitter[] = [...terrainSteam];
    for (const entry of campuses.values()) emitters.push(...entry.steam);
    const sig = emitters.map((e) => `${e.x.toFixed(1)},${e.z.toFixed(1)},${e.y}`).join("|");
    if (sig === steamSig) return;
    steamSig = sig;
    if (steam) {
      ambient.remove(steam.mesh);
      steam.dispose();
      steam = null;
    }
    if (emitters.length && district) {
      steam = createSteam(district.seed, emitters);
      ambient.add(steam.mesh);
    }
  };

  const syncBounds = (): void => {
    if (!layout) return;
    const margin = 10;
    bounds.minX = layout.extent.minX - margin;
    bounds.maxX = layout.extent.maxX + margin;
    bounds.minZ = layout.extent.minZ - margin;
    bounds.maxZ = layout.extent.maxZ + margin;
  };

  const ambientActive = (camera: Camera | undefined): { traffic: boolean; steam: boolean } => {
    if (districtQuality.get() === "low" || !camera) return { traffic: false, steam: false };
    return {
      traffic: traffic ? boxOnScreen(camera, traffic.bounds, frustum, matrix) : false,
      steam: steam ? boxOnScreen(camera, steam.bounds, frustum, matrix) : false,
    };
  };

  /**
   * The shadow pass redraws every caster, so trees, roads and city buildings (most of the district's triangles) stop
   * casting on the low tier and only receive: that keeps the district inside the phone triangle budget (#156).
   */
  const applyTierShadows = (quality: DistrictQuality): void => {
    for (const name of LOW_TIER_NO_CAST_GROUPS) {
      const group = terrainGroup?.getObjectByName(name);
      if (group) group.userData.look = quality === "low" ? { cast: false } : undefined;
    }
  };

  const applyQuality = (quality: DistrictQuality = districtQuality.get()): void => {
    applyTierShadows(quality);
    ctx?.invalidate();
  };

  const pickAt = (ndcX: number, ndcY: number, camera: Camera): DistrictPick | null => {
    if (!layout) return null;
    ndc.set(ndcX, ndcY);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    return pickDistrict(raycaster.ray, layout);
  };

  const pick = (ndcX: number, ndcY: number, camera: Camera): ScenePick | null => {
    const hit = pickAt(ndcX, ndcY, camera);
    if (hit?.kind === "datacenter") return { kind: "datacenter", datacenterId: hit.datacenterId };
    if (hit?.kind === "available" && regionId) return { kind: "buildLot", regionId };
    return null;
  };

  return {
    id: "district",
    root,
    bounds,
    pick,
    getDistrict: () => district,
    getLayout: () => layout,
    focus: () => (layout ? districtFocus(layout) : null),
    pickAt,
    getAmbient: () => ({ traffic, steam, running: clock.running }),
    mount(context, route: SceneRoute) {
      if (route.scene !== "district") return;
      ctx = context;
      if (regionId !== route.regionId) {
        resetContent();
        Object.assign(bounds, DEFAULT_BOUNDS);
      }
      regionId = route.regionId;
      active = true;
      // Clicks / taps are routed by the interaction layer (`src/interaction`), which calls `pick`.
      unsubscribers = [districtQuality.subscribe(applyQuality)];
      context.invalidate();
    },
    unmount() {
      active = false;
      for (const unsubscribe of unsubscribers) unsubscribe();
      unsubscribers = [];
    },
    update(model) {
      if (!model || !regionId) return false;
      if (`${model.seed}:${regionId}` !== builtKey) buildStatic(model);
      const region = model.regions.get(regionId as never);
      const inputs: DatacenterLotInput[] = [];
      for (const id of region?.datacenterIds ?? []) {
        const input = lotInput(model, String(id));
        if (input) inputs.push(input);
      }
      layout = layoutDistrict(district!, inputs);
      syncCampuses(model);
      syncMarkers();
      syncLinks(model);
      syncSteam();
      syncBounds();
      clock.setSim(model.game);
      return false;
    },
    frame() {
      if (!active) return false;
      const frame = clock.frameAt(now());
      const camera = ctx?.getCamera?.();
      const on = ambientActive(camera);
      ambient.visible = districtQuality.get() !== "low";
      if (traffic) {
        traffic.group.visible = on.traffic;
        if (on.traffic) traffic.setTime(frame.animationTime);
      }
      if (steam) {
        steam.mesh.visible = on.steam;
        if (on.steam) steam.setTime(frame.animationTime);
      }
      return clock.running && (on.traffic || on.steam);
    },
    dispose() {
      active = false;
      for (const unsubscribe of unsubscribers) unsubscribe();
      unsubscribers = [];
      clock.dispose();
      resetContent();
    },
  };
}
