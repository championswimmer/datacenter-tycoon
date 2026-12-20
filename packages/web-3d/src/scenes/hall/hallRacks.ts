/**
 * Racks of the hall (#136): `RackSceneSync` with the procedural rack geometry per height class, placed on the hall grid.
 *
 * - Geometry: `getRackGeometry(heightU, widthClass)` from `render/rack`, height/width from the renderer-side form-factor
 *   table (`getRackFormFactor`). One shared geometry per class, one shared rack material → one draw call per class.
 * - Slot for slot: a rack's transform is `hallSlotPosition(dc, row, position)` + the row's facing, i.e. the same
 *   (row, position) the 2D floor view draws (`RenderRack.slot`, straight from the placement).
 * - LED colour by kind (`rackLedColor`); repairing racks get the shader's amber pulse, a warning beacon on top and a
 *   technician at their front.
 * - New racks drop in (`PositionTween` driven by real time, so a paused game still finishes the animation).
 * - Overlay colours are instance attributes written through the same sync (`setOverlayMode`), never a rebuild.
 */
import { Group, Matrix4, Quaternion, Vector3 } from "three";
import type { DatacenterId, RackPlacementId } from "@datacenter-tycoon/game-logic";
import type { RackOverlayValues, RenderModel, RenderRack } from "../../model/types";
import { box, cylinder, mergeParts } from "../../render/geo";
import { getMaterials } from "../../render/materials";
import { getRackGeometry, getRackMaterial, rackLedColor } from "../../render/rack";
import { RACK_DEPTH, getRackFormFactor, rackHeightWorld, type RackWidthClass } from "../../render/rackFormFactor";
import { PositionTween, phaseOffsetForId, type Vec3 } from "../../sync/cosmeticMotion";
import { InstancedMeshSync } from "../../sync/instancedMeshSync";
import { RackSceneSync } from "../../sync/rackSceneSync";
import { ResourceTracker } from "../../sync/resourceTracker";
import { prefersReducedMotion } from "../../engine/motionPrefs";
import type { WorkerSpec } from "../../render/workers";
import { HALL_FLOOR_Y, hallRackFacing, hallRackYaw, hallSlotPosition, type HallGridSource } from "./hallLayout";
import { rackOverlayAttributes, type HallOverlayMode } from "./hallOverlay";

/** Seconds a new rack takes to drop into its slot. */
export const DROP_IN_SECONDS = 0.6;
/** Height (m) a new rack starts above its slot. */
export const DROP_IN_HEIGHT = 4;

export const RACK_ATTRIBUTES = { rackPhase: 1, rackHealth: 1, overlayColor: 3, overlayMix: 1 } as const;

/** Mesh class (height class + width class) of a rack: the key of its shared geometry. */
export function rackClassKey(rack: Pick<RenderRack, "specId" | "kind" | "tier">): string {
  const form = getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier });
  return `${form.heightU}:${form.widthClass}`;
}

export function parseRackClassKey(key: string): { heightU: number; widthClass: RackWidthClass } {
  const [h, w] = key.split(":");
  return { heightU: Number(h), widthClass: w as RackWidthClass };
}

interface Drop {
  rack: RenderRack;
  tween: PositionTween;
  elapsed: number;
}

const BEACON_Y = 0.02;

function beaconGeometry() {
  return mergeParts([cylinder(0.09, 0.09, 0.06, "metalDark", {}, 8), cylinder(0.07, 0.07, 0.1, "warning", { y: 0.06 }, 8), box(0.06, 0.03, 0.06, "sunWarm", { y: 0.16 })]);
}

export class HallRackLayer {
  readonly object = new Group();
  readonly tracker = new ResourceTracker();

  private readonly sync: RackSceneSync;
  private readonly beacons: InstancedMeshSync<RackPlacementId>;
  private readonly beaconGeometry = beaconGeometry();
  private grid: HallGridSource["grid"] = { rows: 1, positionsPerRow: 1 };
  private mode: HallOverlayMode = "none";
  private known: Set<RackPlacementId> | null = null;
  private readonly drops = new Map<RackPlacementId, Drop>();
  private dropOffset = new Map<RackPlacementId, number>();
  private repairing: readonly RenderRack[] = [];
  private lastRacks: readonly RenderRack[] | undefined;

  constructor(private datacenterId: DatacenterId) {
    this.sync = new RackSceneSync({
      classify: rackClassKey,
      createGeometry: (key) => {
        const { heightU, widthClass } = parseRackClassKey(key);
        return getRackGeometry(heightU, widthClass);
      },
      createMaterial: () => getRackMaterial(),
      placement: (rack, target) => this.placeRack(rack, target),
      color: (rack, target) => {
        rackLedColor(rack.kind, rack.tier, target);
      },
      attributes: RACK_ATTRIBUTES,
      writeAttributes: (rack, overlay) => this.attributesFor(rack, overlay),
      scope: new Set([datacenterId]),
      tracker: this.tracker,
      configureMesh: (mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      },
    });
    this.beacons = new InstancedMeshSync<RackPlacementId>({
      geometry: this.beaconGeometry,
      material: getMaterials().emissive,
      name: "repair-beacons",
      chunkSize: 16,
      tracker: this.tracker,
    });
    this.object.name = "hall-racks";
    this.object.add(this.sync.object, this.beacons.object);
  }

  get stats() {
    return this.sync.stats();
  }

  get beaconCount(): number {
    return this.beacons.count;
  }

  get dropCount(): number {
    return this.drops.size;
  }

  /** Racks currently repairing (technicians stand at these). */
  get repairingRacks(): readonly RenderRack[] {
    return this.repairing;
  }

  get rackSync(): RackSceneSync {
    return this.sync;
  }

  /** Switch to another datacenter's hall (or a resized grid): everything is re-synced from scratch. */
  setDatacenter(datacenterId: DatacenterId, grid: HallGridSource["grid"]): void {
    const changed = datacenterId !== this.datacenterId;
    this.grid = grid;
    if (changed) {
      this.datacenterId = datacenterId;
      this.sync.setScope(new Set([datacenterId]));
      this.known = null;
      this.drops.clear();
      this.dropOffset.clear();
      this.lastRacks = undefined;
    }
  }

  /** Brings the rack meshes in line with the model. Returns `true` when something visible changed. */
  apply(model: RenderModel): boolean {
    const racks = model.racksByDatacenter.get(this.datacenterId) ?? [];
    this.registerArrivals(racks);
    let changed = this.sync.apply(model);
    if (racks !== this.lastRacks) {
      this.lastRacks = racks;
      if (this.syncBeacons(racks)) changed = true;
    }
    return changed;
  }

  /** Re-writes every rack's overlay attributes for `mode` (instance attributes only). */
  setOverlayMode(mode: HallOverlayMode, model: RenderModel): void {
    this.mode = mode;
    this.writeOverlay(model.racksByDatacenter.get(this.datacenterId) ?? [], model.overlays.racks);
  }

  /** Re-writes overlay attributes after the model's overlay values changed. */
  refreshOverlay(model: RenderModel): void {
    this.writeOverlay(model.racksByDatacenter.get(this.datacenterId) ?? [], model.overlays.racks);
  }

  /** Advances the drop-in animations by `dtSeconds` of real time. Returns `true` while any is still falling. */
  advance(dtSeconds: number): boolean {
    if (this.drops.size === 0) return false;
    const out: [number, number, number] = [0, 0, 0];
    const touched = new Set<string>();
    for (const [id, drop] of this.drops) {
      drop.elapsed += dtSeconds;
      const t = Math.min(1, drop.elapsed / DROP_IN_SECONDS);
      drop.tween.sample(t, out, easeOutBounce);
      const base = hallSlotPosition({ grid: this.grid }, drop.rack.slot.row, drop.rack.slot.position);
      this.dropOffset.set(id, t >= 1 ? 0 : out[1] - base.y);
      const classKey = this.sync.classKeyOf(id);
      if (classKey) {
        this.placeRack(drop.rack, matrix);
        this.sync.classSync(classKey)?.upsert(id, { matrix });
        touched.add(classKey);
      }
      if (t >= 1) {
        this.drops.delete(id);
        this.dropOffset.delete(id);
      }
    }
    for (const key of touched) this.sync.classSync(key)?.flush();
    return this.drops.size > 0;
  }

  dispose(): void {
    this.sync.dispose();
    this.beacons.dispose();
    this.beaconGeometry.dispose();
    this.object.clear();
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private placeRack(rack: RenderRack, target: Matrix4): void {
    const pos = hallSlotPosition({ grid: this.grid }, rack.slot.row, rack.slot.position, scratchPoint);
    scratchPosition.set(pos.x, pos.y + (this.dropOffset.get(rack.id) ?? 0), pos.z);
    scratchQuaternion.setFromAxisAngle(UP, hallRackYaw(rack.slot.row));
    target.compose(scratchPosition, scratchQuaternion, UNIT);
  }

  private attributesFor(rack: RenderRack, overlay: RackOverlayValues | undefined) {
    return {
      rackPhase: [phaseOffsetForId(rack.id)],
      rackHealth: [rack.health === "repairing" ? 1 : 0],
      ...rackOverlayAttributes(this.mode, overlay),
    };
  }

  private writeOverlay(racks: readonly RenderRack[], overlays: ReadonlyMap<RackPlacementId, RackOverlayValues>): void {
    const touched = new Set<string>();
    for (const rack of racks) {
      const classKey = this.sync.classKeyOf(rack.id);
      if (!classKey) continue;
      this.sync.classSync(classKey)?.upsert(rack.id, { attributes: rackOverlayAttributes(this.mode, overlays.get(rack.id)) });
      touched.add(classKey);
    }
    for (const key of touched) this.sync.classSync(key)?.flush();
  }

  /** Racks that appeared since the previous snapshot start above their slot. The first snapshot never animates. */
  private registerArrivals(racks: readonly RenderRack[]): void {
    const ids = new Set<RackPlacementId>();
    for (const rack of racks) ids.add(rack.id);
    // `prefers-reduced-motion`: new racks simply appear (#160).
    if (this.known && !prefersReducedMotion()) {
      for (const rack of racks) {
        if (this.known.has(rack.id) || this.drops.has(rack.id)) continue;
        const base = hallSlotPosition({ grid: this.grid }, rack.slot.row, rack.slot.position);
        const from: Vec3 = [base.x, base.y + DROP_IN_HEIGHT, base.z];
        const tween = new PositionTween(from);
        tween.retarget([base.x, base.y, base.z]);
        this.drops.set(rack.id, { rack, tween, elapsed: 0 });
        this.dropOffset.set(rack.id, DROP_IN_HEIGHT);
      }
    }
    for (const id of this.drops.keys()) {
      if (!ids.has(id)) {
        this.drops.delete(id);
        this.dropOffset.delete(id);
      }
    }
    this.known = ids;
  }

  private syncBeacons(racks: readonly RenderRack[]): boolean {
    const repairing = racks.filter((rack) => rack.health === "repairing");
    this.repairing = repairing;
    let changed = false;
    const keep = new Set<RackPlacementId>();
    for (const rack of repairing) {
      keep.add(rack.id);
      const pos = hallSlotPosition({ grid: this.grid }, rack.slot.row, rack.slot.position);
      const top = pos.y + rackHeightWorld(getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier }).heightU) + BEACON_Y;
      // beacon sits near the front-right corner of the rack top
      const facing = hallRackFacing(rack.slot.row);
      beaconMatrix.makeTranslation(pos.x + 0.18, top, pos.z + facing * (RACK_DEPTH / 2 - 0.2));
      if (this.beacons.upsert(rack.id, { matrix: beaconMatrix })) changed = true;
    }
    for (const id of beaconIds(this.beacons)) {
      if (!keep.has(id) && this.beacons.remove(id)) changed = true;
    }
    if (this.beacons.flush()) changed = true;
    return changed;
  }
}

function beaconIds(sync: InstancedMeshSync<RackPlacementId>): RackPlacementId[] {
  return [...sync.allocator.ids()];
}

/** Ease-out with two small bounces (a rack dropping onto the raised floor). */
export function easeOutBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

/** Standing technician specs for repairing racks: at the rack's front, facing the door. */
export function technicianSpecs(grid: HallGridSource["grid"], repairing: readonly RenderRack[]): WorkerSpec[] {
  return repairing.map((rack) => {
    const pos = hallSlotPosition({ grid }, rack.slot.row, rack.slot.position);
    const facing = hallRackFacing(rack.slot.row);
    return {
      x: pos.x,
      z: pos.z + facing * (RACK_DEPTH / 2 + 0.42),
      y: HALL_FLOOR_Y,
      ry: facing === 1 ? Math.PI : 0,
      variant: "vest" as const,
      phase: phaseOffsetForId(rack.id),
    };
  });
}

const UP = new Vector3(0, 1, 0);
const UNIT = new Vector3(1, 1, 1);
const scratchPosition = new Vector3();
const scratchQuaternion = new Quaternion();
const scratchPoint = { x: 0, y: 0, z: 0 };
const matrix = new Matrix4();
const beaconMatrix = new Matrix4();
