/**
 * `RackSceneSync` (#99): applies `RenderModel` rack diffs to per-class instanced meshes.
 *
 * It owns no geometry or layout knowledge. The procedural rack geometry (#104/#106) and the hall layout (#135) are
 * injected: `classify` maps a rack to a mesh class (its height class), `createGeometry`/`createMaterial` build the
 * shared GPU resources once per class, and `placement` writes the world transform of the rack's slot.
 *
 * Diffing is reference based and O(changed): `RenderModel.racksByDatacenter` arrays that are `===` the previous
 * ones are skipped wholesale, and within a changed datacenter only racks whose `RenderRack` object changed are
 * re-written (and those writes are themselves compared against the buffers, so unchanged values upload nothing).
 */
import { Color, Group, Matrix4, type BufferGeometry, type InstancedMesh, type Material } from "three";
import type { DatacenterId, RackPlacementId } from "@datacenter-tycoon/game-logic";
import type { RackOverlayValues, RenderModel, RenderRack } from "../model/types.js";
import { InstancedMeshSync, type InstanceData } from "./instancedMeshSync.js";
import type { ResourceTracker } from "./resourceTracker.js";

export interface RackSceneSyncOptions {
  /** Mesh class of a rack, normally its height class (e.g. `"24U"`). One `InstancedMesh` (= draw call) per class. */
  classify(rack: RenderRack): string;
  /** Builds the shared geometry for a class. Called once per class; disposed by `dispose()`. */
  createGeometry(classKey: string): BufferGeometry;
  /** Builds the shared material for a class. Called once per class; disposed by `dispose()`. */
  createMaterial(classKey: string): Material;
  /** Writes the rack's world transform (from the layout) into `target`. */
  placement(rack: RenderRack, target: Matrix4): void;
  /** Writes the rack's instance colour (e.g. LED colour by kind/tier) into `target`. Omit for uncoloured racks. */
  color?(rack: RenderRack, target: Color): void;
  /** Custom per-instance attributes: name → item size, e.g. overlay intensities. */
  attributes?: Readonly<Record<string, number>>;
  /** Fills the custom attributes; `overlay` is the rack's `RenderModel.overlays.racks` entry. */
  writeAttributes?(rack: RenderRack, overlay: RackOverlayValues | undefined): Record<string, ArrayLike<number>>;
  /** Restricts which datacenters are shown (e.g. only the hall being viewed). `null`/omitted shows all. */
  scope?: ReadonlySet<DatacenterId> | null;
  chunkSize?: number;
  tracker?: ResourceTracker;
  configureMesh?(mesh: InstancedMesh, classKey: string): void;
}

export interface RackSceneSyncStats {
  /** Class meshes that exist (including currently empty ones). */
  meshes: number;
  /** Meshes that will issue a draw call (count > 0). */
  drawCalls: number;
  instances: number;
  capacity: number;
  reallocations: number;
}

interface ClassEntry {
  sync: InstancedMeshSync<RackPlacementId>;
  geometry: BufferGeometry;
  material: Material;
}

interface TrackedRack {
  rack: RenderRack;
  classKey: string;
}

const matrixScratch = new Matrix4();
const colorScratch = new Color();

export class RackSceneSync {
  /** Add to the scene once; child meshes are managed here. */
  readonly object: Group;

  private readonly options: RackSceneSyncOptions;
  private readonly classes = new Map<string, ClassEntry>();
  private readonly tracked = new Map<RackPlacementId, TrackedRack>();
  private readonly seenRackArrays = new Map<DatacenterId, readonly RenderRack[]>();
  private scope: ReadonlySet<DatacenterId> | null;
  private disposed = false;

  constructor(options: RackSceneSyncOptions) {
    this.options = options;
    this.scope = options.scope ?? null;
    this.object = new Group();
    this.object.name = "RackSceneSync";
  }

  get trackedRackCount(): number {
    return this.tracked.size;
  }

  /** Changes which datacenters are shown. The next `apply` re-syncs from scratch. */
  setScope(scope: ReadonlySet<DatacenterId> | null): void {
    this.scope = scope;
    this.reset();
  }

  /** Brings the instanced meshes in line with `model`. Returns `true` when any GPU-visible data changed. */
  apply(model: RenderModel): boolean {
    if (this.disposed) throw new Error("RackSceneSync is disposed");
    let changed = false;

    const present = new Set<DatacenterId>();
    for (const [dcId, racks] of model.racksByDatacenter) {
      if (this.scope && !this.scope.has(dcId)) continue;
      present.add(dcId);
      const previous = this.seenRackArrays.get(dcId);
      if (previous === racks) continue;
      this.seenRackArrays.set(dcId, racks);
      if (this.syncDatacenter(dcId, previous, racks, model)) changed = true;
    }

    for (const [dcId, previous] of this.seenRackArrays) {
      if (present.has(dcId)) continue;
      this.seenRackArrays.delete(dcId);
      for (const rack of previous) {
        if (this.removeIfOwned(rack.id, dcId)) changed = true;
      }
    }

    for (const entry of this.classes.values()) {
      if (entry.sync.flush()) changed = true;
    }
    return changed;
  }

  stats(): RackSceneSyncStats {
    let drawCalls = 0;
    let instances = 0;
    let capacity = 0;
    let reallocations = 0;
    for (const { sync } of this.classes.values()) {
      if (sync.count > 0) drawCalls += 1;
      instances += sync.count;
      capacity += sync.capacity;
      reallocations += sync.reallocationCount;
    }
    return { meshes: this.classes.size, drawCalls, instances, capacity, reallocations };
  }

  /** The instanced mesh sync for a class (for tests and overlay code that needs direct access). */
  classSync(classKey: string): InstancedMeshSync<RackPlacementId> | undefined {
    return this.classes.get(classKey)?.sync;
  }

  /** Geometries and materials created through the factories and still owned by this sync (for leak accounting). */
  ownedResources(): object[] {
    const owned: object[] = [];
    for (const entry of this.classes.values()) owned.push(entry.geometry, entry.material);
    return owned;
  }

  classKeyOf(id: RackPlacementId): string | undefined {
    return this.tracked.get(id)?.classKey;
  }

  /** Disposes all meshes plus the geometries and materials created through the factories. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.classes.values()) {
      entry.sync.dispose();
      this.object.remove(entry.sync.object);
      // Resources tagged `userData.shared` (the cached rack geometry, the shared rack material) outlive this sync.
      if (entry.geometry.userData.shared !== true) entry.geometry.dispose();
      if (entry.material.userData.shared !== true) entry.material.dispose();
    }
    this.classes.clear();
    this.tracked.clear();
    this.seenRackArrays.clear();
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private reset(): void {
    for (const entry of this.classes.values()) entry.sync.clear();
    this.tracked.clear();
    this.seenRackArrays.clear();
    for (const entry of this.classes.values()) entry.sync.flush();
  }

  private syncDatacenter(
    dcId: DatacenterId,
    previous: readonly RenderRack[] | undefined,
    next: readonly RenderRack[],
    model: RenderModel,
  ): boolean {
    let changed = false;
    if (previous) {
      const nextIds = new Set<RackPlacementId>();
      for (const rack of next) nextIds.add(rack.id);
      for (const rack of previous) {
        if (!nextIds.has(rack.id) && this.removeIfOwned(rack.id, dcId)) changed = true;
      }
    }
    for (const rack of next) {
      const existing = this.tracked.get(rack.id);
      if (existing?.rack === rack) continue;
      if (this.upsertRack(rack, existing, model)) changed = true;
    }
    return changed;
  }

  /** Removes a rack only if `dcId` still owns it (a rack that moved to another datacenter is left alone). */
  private removeIfOwned(id: RackPlacementId, dcId: DatacenterId): boolean {
    const tracked = this.tracked.get(id);
    if (!tracked || tracked.rack.datacenterId !== dcId) return false;
    this.tracked.delete(id);
    return this.classes.get(tracked.classKey)!.sync.remove(id);
  }

  private upsertRack(rack: RenderRack, existing: TrackedRack | undefined, model: RenderModel): boolean {
    const classKey = this.options.classify(rack);
    let changed = false;
    if (existing && existing.classKey !== classKey) {
      this.classes.get(existing.classKey)!.sync.remove(rack.id);
      changed = true;
    }
    const entry = this.classEntry(classKey);

    const data: InstanceData = {};
    this.options.placement(rack, matrixScratch);
    data.matrix = matrixScratch;
    if (this.options.color) {
      this.options.color(rack, colorScratch);
      data.color = colorScratch;
    }
    if (this.options.writeAttributes) {
      data.attributes = this.options.writeAttributes(rack, model.overlays.racks.get(rack.id));
    }
    if (entry.sync.upsert(rack.id, data)) changed = true;
    this.tracked.set(rack.id, { rack, classKey });
    return changed;
  }

  private classEntry(classKey: string): ClassEntry {
    const existing = this.classes.get(classKey);
    if (existing) return existing;
    const { tracker } = this.options;
    const geometry = this.options.createGeometry(classKey);
    const material = this.options.createMaterial(classKey);
    tracker?.trackGeometry(geometry);
    tracker?.trackMaterial(material);
    const sync = new InstancedMeshSync<RackPlacementId>({
      geometry,
      material,
      attributes: this.options.attributes,
      colors: this.options.color !== undefined,
      chunkSize: this.options.chunkSize,
      name: `racks:${classKey}`,
      tracker,
      configureMesh: this.options.configureMesh ? (mesh) => this.options.configureMesh!(mesh, classKey) : undefined,
    });
    this.object.add(sync.object);
    const entry: ClassEntry = { sync, geometry, material };
    this.classes.set(classKey, entry);
    return entry;
  }
}
