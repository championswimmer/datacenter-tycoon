/**
 * The datacenter hall scene (#134): a cut-away interior of one datacenter, built from the RenderModel.
 *
 *   structure   building shell (walls / roof / posts from `render/shells`, cutaway materials #137), raised floor and slot
 *               pads (#135), support equipment (#113), ground
 *   plumbing    liquid-cooled halls only: coolant pipes under the raised floor, grating over the trunks, a fitting per slot
 *   racks       `RackSceneSync` per height class, repairing beacons, drop-in animation (#136)
 *   crew        walking maintenance staff + technicians (#138)
 *   overlays    power / thermal / network / health through instance attributes (#139)
 *
 * The structure is rebuilt only when the grid / shell style / effective infrastructure of the datacenter changes; racks
 * and overlays are incremental. Animation (LED blink, walking) follows the sim clock and stops while the game is paused.
 */
import { Group, Raycaster, Vector2, type Camera, type Mesh } from "three";
import type { DatacenterId } from "@datacenter-tycoon/game-logic";
import type { SceneContext, SceneModule } from "../../engine/sceneModule";
import type { ScenePick } from "../../engine/scenePick";
import { pickHall, type HallPickContext } from "../../interaction/hallPicking";
import { resolveBounds } from "../../engine/cameraMath";
import type { SceneBounds, SceneRoute } from "../../engine/types";
import type { RenderDatacenter, RenderModel, RenderRack } from "../../model/types";
import { box, mergeParts, meshOf } from "../../render/geo";
import { getMaterials } from "../../render/materials";
import { buildFloorSlabGeometry, buildShell, shellStyleForSpec, type Shell } from "../../render/shells";
import { setRackTime } from "../../render/rack";
import { setWorkerTime } from "../../render/workers";
import { AnimationClock, type TickFractionSource } from "../../sync/animationClock";
import { tickFractionStoreSource } from "../../sync/tickFractionSource";
import { applyCutawayMaterials, configureCutaway } from "./hallCutaway";
import { buildHallEquipment, planHallEquipment } from "./hallEquipment";
import { HallCoolantLayer } from "./hallCoolantLayer";
import { coolantKey, planCoolantPipes } from "./hallCoolantPipes";
import { HallFloor } from "./hallFloor";
import { hallBounds, hallDimensions } from "./hallLayout";
import { applyFloorOverlay, type HallOverlayMode } from "./hallOverlay";
import { getHallOverlayMode, subscribeHallOverlayMode } from "./hallOverlayStore";
import { HallRackLayer, technicianSpecs } from "./hallRacks";
import { HallCrew, planWalkingStaff } from "./hallStaff";

export interface HallSceneOptions {
  /** Source of the sub-tick fraction (default: the 2D client's store). Injected in tests. */
  tickSource?: TickFractionSource;
  /** Milliseconds without a tick-fraction update after which the sim counts as paused. */
  pausedAfterMs?: number;
  now?: () => number;
}

/** Test/debug view of the live hall. */
export interface HallSceneState {
  datacenterId: DatacenterId | null;
  shell: Shell | null;
  floor: HallFloor | null;
  /** Coolant plumbing of a liquid-cooled hall; `null` for air / hybrid halls. */
  coolant: HallCoolantLayer | null;
  racks: HallRackLayer | null;
  crew: HallCrew;
  overlayMode: HallOverlayMode;
}

export interface HallSceneModule extends SceneModule<RenderModel> {
  readonly state: HallSceneState;
  /** Rack in grid slot (`row`, `position`) of the shown datacenter: O(1), from the last model. */
  getRackAt(row: number, position: number): RenderRack | undefined;
  /** The datacenter the hall currently shows (from the last model). */
  getDatacenter(): RenderDatacenter | null;
  /** Same as `SceneModule.pick`, non-optional. */
  pick(ndcX: number, ndcY: number, camera: Camera): ScenePick | null;
}

function structureKey(dc: RenderDatacenter): string {
  return `${shellStyleForSpec(dc.specId, dc.grid.rows, dc.grid.positionsPerRow)}:${dc.grid.rows}x${dc.grid.positionsPerRow}`;
}

function equipmentKey(dc: RenderDatacenter): string {
  return `${dc.infrastructure.coolingType}:${dc.infrastructure.networkType}:${dc.upgrades.networkType?.level ?? 0}:${structureKey(dc)}`;
}

function findDatacenter(model: unknown, id: string): RenderDatacenter | undefined {
  return (model as RenderModel | undefined)?.datacenters?.get(id as DatacenterId);
}

export function createHallScene(options: HallSceneOptions = {}): HallSceneModule {
  const root = new Group();
  root.name = "hall";
  const bounds: SceneBounds = hallBounds(null);
  const tickSource = options.tickSource ?? tickFractionStoreSource;
  const pausedAfterMs = options.pausedAfterMs ?? 600;
  const now = options.now ?? (() => performance.now());
  const clock = new AnimationClock({ source: tickSource });
  const crew = new HallCrew();

  let ctx: SceneContext | null = null;
  let datacenterId: DatacenterId | null = null;
  let structure: Group | null = null;
  let equipment: Group | null = null;
  let shell: Shell | null = null;
  let floor: HallFloor | null = null;
  let coolant: HallCoolantLayer | null = null;
  let racks: HallRackLayer | null = null;
  let currentStructureKey = "";
  let currentEquipmentKey = "";
  let currentCoolantKey = "";
  let coolantRacks: unknown;
  let appliedMode: HallOverlayMode = "none";
  let lastRacksArray: unknown;
  let lastOverlays: unknown;
  let lastTickMs = Number.NEGATIVE_INFINITY;
  let animating = false;
  let unsubscribeTick: (() => void) | null = null;
  let unsubscribeMode: (() => void) | null = null;
  let shownDatacenter: RenderDatacenter | null = null;
  let pickedRacks: readonly RenderRack[] | undefined;
  let rackBySlot = new Map<number, RenderRack>();
  const raycaster = new Raycaster();
  const ndc = new Vector2();

  const state: HallSceneState = {
    get datacenterId() { return datacenterId; },
    get shell() { return shell; },
    get floor() { return floor; },
    get coolant() { return coolant; },
    get racks() { return racks; },
    crew,
    get overlayMode() { return appliedMode; },
  };
  root.add(crew.object);

  function disposeGroup(group: Group | null): void {
    if (!group) return;
    group.removeFromParent();
    group.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry.userData.shared !== true) mesh.geometry.dispose();
      if ((mesh as { isInstancedMesh?: boolean }).isInstancedMesh) (mesh as unknown as { dispose(): void }).dispose();
    });
  }

  function buildStructure(dc: RenderDatacenter): void {
    disposeGroup(structure);
    floor?.dispose();
    const group = new Group();
    group.name = "hall-structure";
    const style = shellStyleForSpec(dc.specId, dc.grid.rows, dc.grid.positionsPerRow);
    const built = buildShell({ style, rows: dc.grid.rows, positionsPerRow: dc.grid.positionsPerRow });
    // The hall shows the main building only: the yard, wings and parking belong to the district scene.
    if (built.extras) {
      built.extras.removeFromParent();
      disposeGroup(built.extras);
    }
    applyCutawayMaterials(built);
    group.add(built.group);

    const nextFloor = new HallFloor(dc);
    group.add(nextFloor.object);

    const { width, depth } = hallDimensions(dc);
    const palette = getMaterials().palette;
    const ground = meshOf(
      mergeParts([
        box(width + 7, 0.12, depth + 7, "sidewalk", { y: -0.36 }),
        box(width + 90, 0.1, depth + 90, "grassLight", { y: -0.5 }),
      ]),
      palette,
      "hall-ground",
    );
    group.add(ground);

    shell = built;
    floor = nextFloor;
    structure = group;
    root.add(group);
    Object.assign(bounds, hallBounds(dc));
    applyCutaway();
    currentStructureKey = structureKey(dc);
    currentCoolantKey = ""; // the new floor has no grating yet
    lastRacksArray = undefined;
    lastOverlays = undefined;
    appliedMode = "none";
  }

  function buildEquipment(dc: RenderDatacenter): void {
    disposeGroup(equipment);
    equipment = buildHallEquipment(planHallEquipment(dc));
    root.add(equipment);
    currentEquipmentKey = equipmentKey(dc);
  }

  /** Pipes under the floor and the grating above them: built for liquid halls, removed again otherwise. */
  function buildCoolant(dc: RenderDatacenter): void {
    const hadPipes = coolant !== null;
    coolant?.dispose();
    coolant = null;
    const plan = planCoolantPipes(dc);
    if (plan.active || hadPipes) {
      floor?.setGrates(plan.openings);
      if (shell) {
        // The slab is cut open under the grating, so the pipes lie in a real trench (an uncut slab again for air / hybrid).
        const { width, depth } = shell.footprint;
        shell.floor.geometry.dispose();
        shell.floor.geometry = buildFloorSlabGeometry(width, depth, shell.floorSwatch, plan.network.trench);
      }
    }
    if (plan.active) {
      coolant = new HallCoolantLayer(plan);
      root.add(coolant.object);
    }
    currentCoolantKey = coolantKey(dc);
    coolantRacks = undefined;
  }

  /** Slot → rack index for picking; rebuilt only when the datacenter's rack array changes. */
  function indexRacks(dc: RenderDatacenter, rackList: readonly RenderRack[]): void {
    shownDatacenter = dc;
    if (rackList === pickedRacks) return;
    pickedRacks = rackList;
    rackBySlot = new Map(rackList.map((rack) => [rack.slot.index, rack]));
  }

  function getRackAt(row: number, position: number): RenderRack | undefined {
    const dc = shownDatacenter;
    return dc ? rackBySlot.get(row * dc.grid.positionsPerRow + position) : undefined;
  }

  function pick(ndcX: number, ndcY: number, camera: Camera): ScenePick | null {
    const dc = shownDatacenter;
    if (!dc) return null;
    ndc.set(ndcX, ndcY);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const context: HallPickContext = { datacenterId: String(dc.id), grid: dc.grid, rackAt: getRackAt };
    return pickHall(raycaster.ray, context);
  }

  function syncDatacenter(dc: RenderDatacenter, model: RenderModel): void {
    if (structureKey(dc) !== currentStructureKey || !structure) {
      buildStructure(dc);
      racks?.dispose();
      racks?.object.removeFromParent();
      racks = null;
    }
    if (equipmentKey(dc) !== currentEquipmentKey) buildEquipment(dc);
    if (coolantKey(dc) !== currentCoolantKey) buildCoolant(dc);
    if (!racks) {
      racks = new HallRackLayer(dc.id);
      root.add(racks.object);
    }
    racks.setDatacenter(dc.id, dc.grid);
    racks.apply(model);

    const mode = getHallOverlayMode();
    const rackList = model.racksByDatacenter.get(dc.id) ?? [];
    indexRacks(dc, rackList);
    if (coolant && rackList !== coolantRacks) {
      const taken = new Set(rackList.map((rack) => rack.slot.index));
      coolant.setOccupancy((slotIndex) => taken.has(slotIndex));
      coolantRacks = rackList;
    }
    const overlaysChanged = rackList !== lastRacksArray || model.overlays.racks !== lastOverlays;
    if (mode !== appliedMode || overlaysChanged) {
      racks.setOverlayMode(mode, model);
      applyFloorOverlay(floor!, mode, rackList, model.overlays.racks, dc.grid.rows, dc.grid.positionsPerRow);
      appliedMode = mode;
      lastRacksArray = rackList;
      lastOverlays = model.overlays.racks;
    }

    crew.set(planWalkingStaff(dc, dc.id, dc.staffing.maintenanceStaff), technicianSpecs(dc.grid, racks.repairingRacks));
  }

  /**
   * Roof fade distances come from the camera's *effective* furthest zoom-out, which depends on the screen's aspect (a
   * portrait phone can zoom out further to fit the hall's width); the camera is not known when the structure is built, so
   * this runs again from `frame` when the aspect changes.
   */
  let cutawayAspect = 0;
  function applyCutaway(): void {
    if (!shell) return;
    const aspect = (ctx?.getCamera?.() as { aspect?: number } | undefined)?.aspect;
    cutawayAspect = aspect && aspect > 0 ? aspect : 0;
    const maxDistance = cutawayAspect ? resolveBounds(bounds, cutawayAspect).maxDistance : bounds.maxDistance;
    configureCutaway({ maxDistance, wallHeight: shell.wallHeight });
  }

  function frame(): void {
    const aspect = (ctx?.getCamera?.() as { aspect?: number } | undefined)?.aspect ?? 0;
    if (shell && aspect > 0 && aspect !== cutawayAspect) applyCutaway();
  }

  function mount(context: SceneContext, route: SceneRoute): void {
    ctx = context;
    datacenterId = route.scene === "hall" ? (route.datacenterId as DatacenterId) : null;
    // Fit the camera bounds before the engine reads them (the model is already held by the host).
    const dc = datacenterId ? findDatacenter(context.getModel?.(), datacenterId) : undefined;
    Object.assign(bounds, hallBounds(dc ?? null));
    applyCutaway();
    clock.setSim({ speed: 1, paused: true });
    unsubscribeTick = tickSource.subscribe(() => {
      lastTickMs = now();
      clock.setSim({ speed: 1, paused: false });
      if (!animating) ctx?.wake?.();
    });
    unsubscribeMode = subscribeHallOverlayMode(() => ctx?.wake?.());
  }

  function unmount(): void {
    shownDatacenter = null;
    pickedRacks = undefined;
    rackBySlot = new Map();
    unsubscribeTick?.();
    unsubscribeMode?.();
    unsubscribeTick = null;
    unsubscribeMode = null;
    ctx = null;
    animating = false;
  }

  function update(model: RenderModel | undefined, dt: number): boolean {
    const dc = datacenterId && model ? model.datacenters.get(datacenterId) : undefined;
    if (!dc || !model) return false;

    const before = currentStructureKey;
    syncDatacenter(dc, model);
    if (before !== currentStructureKey) ctx?.invalidate();

    if (now() - lastTickMs > pausedAfterMs) clock.setSim({ speed: 1, paused: true });
    const frame = clock.frameAt(now());
    setRackTime(frame.animationTime);
    setWorkerTime(frame.animationTime);
    const dropping = racks?.advance(dt) ?? false;
    animating = dropping || clock.running;
    return animating;
  }

  return {
    id: "hall",
    root,
    bounds,
    state,
    getRackAt,
    getDatacenter: () => shownDatacenter,
    parentRoute: () => (shownDatacenter ? { scene: "district", regionId: String(shownDatacenter.regionId) } : null),
    pick,
    mount,
    update,
    frame,
    unmount,
    dispose() {
      unmount();
      racks?.dispose();
      crew.dispose();
      floor?.dispose();
      coolant?.dispose();
      clock.dispose();
      disposeGroup(equipment);
      disposeGroup(structure);
    },
  };
}
