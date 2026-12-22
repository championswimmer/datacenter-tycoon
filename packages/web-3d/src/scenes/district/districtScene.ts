/**
 * The city district scene module (#129): a per-region campus view. Plain TypeScript behind the `SceneModule` contract.
 *
 *   terrain      generated once per (game seed, region, lot grid)    (#130, plan 057)
 *   campuses     one baked shell + attachments per datacenter lot   (#131)
 *   links        power network + fibre conduits                      (#132)
 *   ambient      GPU traffic + cooling-tower steam                   (#133)
 *
 * The lot grid, the roads, the infrastructure lots and which lot each datacenter stands on come from game logic (the
 * `RenderModel`'s `RenderRegion.grid` and `RenderDatacenter.lotId`); everything else (town, trees, yards, traffic) is
 * cosmetic and never stored in `GameState`.
 */
import { Box3, Frustum, Group, Matrix4, Plane, Raycaster, Vector2, Vector3, type Camera, type InstancedMesh } from "three";
import { disposeObject3D } from "../../engine/disposal";
import { diagonalViewFit } from "../../engine/cameraMath";
import type { SceneArrival, SceneFocus, SceneModule } from "../../engine/sceneModule";
import type { ScenePick } from "../../engine/scenePick";
import type { SceneBounds, SceneRoute, ViewFit } from "../../engine/types";
import type { RenderBuilding, RenderModel } from "../../model/types";
import { AnimationClock } from "../../sync/animationClock";
import { buildAvailableMarker, buildCampus, buildFreeLots, buildYards } from "./campus";
import { DISTRICT_TILE, generateDistrict, type District, type DistrictGridInput, type WorldRect } from "./districtGenerator";
import { districtQuality, type DistrictQuality } from "./quality";
import { MIN_LOT_TAP_PX, pickDistrictOnScreen, tapFriendlyFit } from "./lotTapTargets";
import { layoutDistrict, pickDistrict, type DatacenterLotInput, type DistrictLayout, type DistrictPick } from "./districtLayout";
import { linksSignature, planInfrastructureLinks, powerNetworkPolylines, type LinkBuilding } from "./infrastructureLinks";
import { buildFiberLinks, buildPowerNetwork } from "./linkMeshes";
import { createSteam, type Steam, type SteamEmitter } from "./steam";
import { buildTerrain, LOW_TIER_NO_CAST_GROUPS } from "./terrain";
import { createTraffic, findRoadLoops, planTraffic, type Traffic } from "./traffic";

export interface DistrictSceneOptions {
  /** Wall-clock source for the animation clock (tests). */
  now?: () => number;
  /**
   * While this returns `true` the district always opens on the whole lot grid, even when the player comes from a hall: a rack
   * move across the map needs every destination in view (wired to "a move is in progress" by the default scene registry).
   */
  overview?: () => boolean;
}

type Viewport = { width: number; height: number };

export interface DistrictSceneModule extends SceneModule<RenderModel> {
  /** Current generated district / layout (after the first `update`). */
  getDistrict(): District | null;
  getLayout(): DistrictLayout | null;
  /** The camera's starting framing (see `districtFocus`), null until the layout exists. */
  focus(arrival?: SceneArrival): SceneFocus | null;
  /** Resolve a screen point (NDC) to what is there; the same path a click takes. */
  pickAt(ndcX: number, ndcY: number, camera: Camera, viewport?: Viewport): DistrictPick | null;
  /** Same as `SceneModule.pick`, non-optional: the datacenter campus / "build here" lot under a screen point. */
  pick(ndcX: number, ndcY: number, camera: Camera, viewport?: Viewport): ScenePick | null;
  /** Ambient objects, for tests and debugging. */
  getAmbient(): { traffic: Traffic | null; steam: Steam | null; running: boolean };
}

/** Tallest thing the default framings leave room for above the ground (cooling towers, the hyperscale roof, trees). */
const FRAME_HEIGHT = 40;
/** Breathing room around what the district camera frames: the top bar and the bottom panels overlap the screen edges. */
const FRAME_PADDING = { width: 1.06, height: 1.16 } as const;
/** The lot framing shows the lot plus the road tiles around it. */
const LOT_FRAME_ROAD = 2 * DISTRICT_TILE;
const GROUND = new Plane(new Vector3(0, 1, 0), 0);
const _ground = new Vector3();

function paddedFit(rect: WorldRect, extra: number): ViewFit {
  const fit = diagonalViewFit(rect.maxX - rect.minX + extra, rect.maxZ - rect.minZ + extra, FRAME_HEIGHT);
  return { halfWidth: fit.halfWidth * FRAME_PADDING.width, halfHeight: fit.halfHeight * FRAME_PADDING.height };
}

const centreOf = (rect: WorldRect): { x: number; z: number } => ({ x: (rect.minX + rect.maxX) / 2, z: (rect.minZ + rect.maxZ) / 2 });

/** The whole lot grid (with its perimeter roads) fits the screen: the camera's furthest zoom-out and its default. */
export function districtGridFit(layout: Pick<DistrictLayout, "lotGrid">): ViewFit {
  return paddedFit(layout.lotGrid, 0);
}

/**
 * Where the district camera starts: the middle of the whole lot grid, zoomed so all of it fits. Arriving from a datacenter's
 * hall (zooming out of it, or the back button) it frames the lot that datacenter stands on instead, so the player lands
 * where they were.
 *
 * On a small screen the whole grid would show lots too small to tap (a phone portrait: ~35 px): the default view is then zoomed in to
 * the scale where a lot is {@link MIN_LOT_TAP_PX} px (`tapFriendlyFit`), centred on the default build lot. The whole grid is one
 * pinch-out away (the furthest zoom-out is unchanged) and `wholeGrid` (a rack move needs every destination in view) keeps it.
 */
export function districtFocus(layout: DistrictLayout, arrival?: SceneArrival, options: { wholeGrid?: boolean } = {}): SceneFocus {
  const from = arrival?.from;
  const lot = from?.scene === "hall" ? layout.lotByDatacenter.get(from.datacenterId) : undefined;
  if (lot) return { ...centreOf(lot.rect), fit: paddedFit(lot.rect, LOT_FRAME_ROAD) };
  const gridFit = districtGridFit(layout);
  const sample = layout.freeLots[0]?.rect ?? layout.lots[0]?.rect ?? layout.infrastructure[0]?.rect;
  const closer = !options.wholeGrid && arrival?.viewport && sample ? tapFriendlyFit({ viewport: arrival.viewport, gridFit, lot: sample }) : null;
  if (closer) return { ...centreOf(layout.available?.rect ?? layout.lotGrid), fit: closer };
  return { ...centreOf(layout.lotGrid), fit: gridFit };
}

const DEFAULT_BOUNDS: SceneBounds = {
  minX: -220,
  maxX: 220,
  minZ: -200,
  maxZ: 200,
  minDistance: 30,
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

/** What the static terrain depends on besides the seed: the lot grid's size and kinds (never its occupancy). */
function gridKey(grid: DistrictGridInput): string {
  return `${grid.cols}x${grid.rows}:${grid.lots.map((lot) => `${lot.kind[0]}${lot.kind.length}`).join("")}`;
}

const NEVER_TICKS = { get: () => 0, subscribe: () => () => undefined };

function lotInput(model: RenderModel, id: string): DatacenterLotInput | null {
  const dc = model.datacenters.get(id as never);
  if (!dc) return null;
  return { id: String(dc.id), specId: String(dc.specId), builtAtTick: dc.builtAtTick, lotId: dc.lotId, grid: { rows: dc.grid.rows, positionsPerRow: dc.grid.positionsPerRow } };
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
  const yardRoot = new Group();
  yardRoot.name = "yards";
  const markerRoot = new Group();
  markerRoot.name = "lot-markers";
  const linkRoot = new Group();
  linkRoot.name = "links";
  root.add(campusRoot, yardRoot, markerRoot, linkRoot, ambient);
  const campuses = new Map<string, { building: RenderBuilding; key: string; group: Group; steam: SteamEmitter[] }>();
  let markerSig = "";
  let yardSig = "";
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
    clear(yardRoot);
    clear(linkRoot);
    traffic?.dispose();
    steam?.dispose();
    clear(ambient);
    traffic = null;
    steam = null;
    campuses.clear();
    markerSig = "";
    yardSig = "";
    linkSig = "";
    steamSig = "";
    district = null;
    layout = null;
    builtKey = "";
  };

  const buildStatic = (model: RenderModel, grid: DistrictGridInput, key: string): void => {
    resetContent();
    district = generateDistrict(model.seed, regionId!, grid);
    const terrain = buildTerrain(district, { lowDetail: districtQuality.get() === "low" });
    terrainGroup = terrain.group;
    terrainSteam = terrain.steam;
    applyTierShadows(districtQuality.get());
    root.add(terrainGroup);
    applyTierDensity();
    const plan = planTraffic(district.seed, findRoadLoops(district));
    if (plan.length) {
      traffic = createTraffic(plan);
      ambient.add(traffic.group);
    }
    builtKey = key;
  };

  const syncCampuses = (model: RenderModel): void => {
    if (!layout) return;
    const wanted = new Set<string>();
    for (const lot of layout.lots) {
      const building = model.buildings.get(lot.datacenterId as never);
      if (!building) continue;
      wanted.add(lot.datacenterId);
      const key = `${lot.lotId}:${lot.origin.x.toFixed(2)}:${lot.origin.z.toFixed(2)}`;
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
    const sig = layout.freeLots.map((l) => l.lotId).join(",");
    if (sig === markerSig) return;
    markerSig = sig;
    clear(markerRoot);
    markerRoot.add(buildFreeLots(layout.freeLots.slice(1), district!.seed));
    if (layout.available) markerRoot.add(buildAvailableMarker(layout.available));
    applyTierDensity();
  };

  /** Cosmetic yards (car parks, trees) around the datacenters; rebuilt only when a lot's occupant or style changes. */
  const syncYards = (): void => {
    if (!layout || !district) return;
    const sig = layout.lots.map((l) => `${l.lotId}:${l.style}`).join(",");
    if (sig === yardSig) return;
    yardSig = sig;
    clear(yardRoot);
    yardRoot.add(buildYards(layout.lots, district.seed));
    applyTierDensity();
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
    linkRoot.add(buildPowerNetwork(powerNetworkPolylines(district, [...links.powerTrunks, ...links.powerFeeds])));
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
    // The region is ~1.2 km wide: the default view and the furthest zoom-out frame the whole lot grid (the rig resolves the
    // distances from the viewport), and the close-up limit leaves room to see one datacenter's detail.
    bounds.fit = districtGridFit(layout);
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

  /** Low tier: thin every group tagged `userData.thin` (town trees and buildings, free-lot woodland, yards) to its share. */
  const applyTierDensity = (quality: DistrictQuality = districtQuality.get()): void => {
    root.traverse((object) => {
      const thin = object.userData.thin as number | undefined;
      if (thin === undefined) return;
      object.traverse((child) => {
        const mesh = child as InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        mesh.userData.fullCount ??= mesh.count;
        const full = mesh.userData.fullCount as number;
        mesh.count = quality === "low" ? Math.ceil(full * thin) : full;
      });
    });
  };

  const applyQuality = (quality: DistrictQuality = districtQuality.get()): void => {
    // Road tiles come in two detail levels: crossing the low-tier boundary rebuilds the terrain on the next model update.
    if (builtKey && builtKey.endsWith(":low") !== (quality === "low")) {
      builtKey = "";
      ctx?.wake?.();
    }
    applyTierShadows(quality);
    applyTierDensity(quality);
    ctx?.invalidate();
  };

  const pickAt = (ndcX: number, ndcY: number, camera: Camera, viewport?: Viewport): DistrictPick | null => {
    if (!layout) return null;
    ndc.set(ndcX, ndcY);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const exact = pickDistrict(raycaster.ray, layout);
    if (exact || !viewport) return exact;
    // A miss on a screen where lots are too small to tap (a phone): the lot under the finger, or the nearest one, still counts.
    const ground = raycaster.ray.intersectPlane(GROUND, _ground);
    return pickDistrictOnScreen(layout, camera, viewport, { x: ndcX, y: ndcY }, ground ? { x: ground.x, z: ground.z } : null);
  };

  const pick = (ndcX: number, ndcY: number, camera: Camera, viewport?: Viewport): ScenePick | null => {
    const hit = pickAt(ndcX, ndcY, camera, viewport);
    if (hit?.kind === "datacenter") return { kind: "datacenter", datacenterId: hit.datacenterId };
    if (hit?.kind === "freeLot" && regionId) return { kind: "buildLot", regionId, lotId: hit.lotId };
    if (hit?.kind === "infrastructure" && regionId) return { kind: "infrastructure", regionId, lotId: hit.lotId, infrastructureKind: hit.infrastructureKind };
    return null;
  };

  return {
    id: "district",
    root,
    bounds,
    pick,
    getDistrict: () => district,
    getLayout: () => layout,
    focus: (arrival) => (layout ? districtFocus(layout, options.overview?.() ? undefined : arrival) : null),
    pickAt,
    getAmbient: () => ({ traffic, steam, running: clock.running }),
    mount(context, route: SceneRoute) {
      if (route.scene !== "district") return;
      ctx = context;
      if (regionId !== route.regionId) {
        resetContent();
        Object.assign(bounds, DEFAULT_BOUNDS);
        delete bounds.fit;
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
      const region = model.regions.get(regionId as never);
      if (!region) return false;
      const grid: DistrictGridInput = region.grid;
      const key = `${model.seed}:${regionId}:${gridKey(grid)}:${districtQuality.get() === "low" ? "low" : "full"}`;
      if (key !== builtKey) buildStatic(model, grid, key);
      const inputs: DatacenterLotInput[] = [];
      for (const id of region.datacenterIds) {
        const input = lotInput(model, String(id));
        if (input) inputs.push(input);
      }
      layout = layoutDistrict(district!, inputs);
      syncCampuses(model);
      syncMarkers();
      syncYards();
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
