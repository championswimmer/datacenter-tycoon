/**
 * `InstancedMeshSync` (#99): one growable `InstancedMesh` keyed by entity id.
 *
 * - id → slot via {@link InstancedSlotAllocator}; removal swaps the last instance into the hole.
 * - Capacity grows (and trims) in chunks by *recreating* the `InstancedMesh` (the old one is disposed, which frees its
 *   GPU buffers in a real renderer). Owners hold the stable {@link InstancedMeshSync.object} group, never the mesh.
 * - Writes compare against what is already in the buffer; a buffer is only marked dirty (with a tight update range)
 *   when a value actually changed, so an unchanged `apply()` uploads nothing.
 * - `flush()` publishes `mesh.count`, the update ranges and — only if matrices changed — a fresh bounding sphere so
 *   frustum culling stays correct.
 * - Custom per-instance attributes (`InstancedBufferAttribute`s, e.g. overlay intensities) live on a geometry derived
 *   from the injected one, so the injected geometry can be shared between syncs without attribute collisions.
 *
 * The geometry and material are *injected* and not disposed here: whoever created them owns them.
 */
import {
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type Material,
} from "three";
import type { ResourceTracker } from "./resourceTracker.js";
import { DEFAULT_CHUNK_SIZE, InstancedSlotAllocator } from "./slotAllocator.js";

export interface InstanceData {
  matrix?: Matrix4;
  color?: Color;
  /** Values for custom per-instance attributes by name; each must have `itemSize` numbers. */
  attributes?: Readonly<Record<string, ArrayLike<number>>>;
}

export interface InstancedMeshSyncOptions {
  geometry: BufferGeometry;
  material: Material | Material[];
  /** Custom per-instance attributes: name → item size (1–4). Names must match the shader's attribute names. */
  attributes?: Readonly<Record<string, number>>;
  /** Create the `instanceColor` buffer up front. It is also created lazily by the first `color`. */
  colors?: boolean;
  chunkSize?: number;
  name?: string;
  /** Called for every (re)created mesh, e.g. to set `castShadow`, `receiveShadow` or `renderOrder`. */
  configureMesh?: (mesh: InstancedMesh) => void;
  tracker?: ResourceTracker;
}

interface DirtyRange {
  min: number;
  max: number;
}

const IDENTITY = new Matrix4();
const WHITE = new Color(1, 1, 1);

function newRange(): DirtyRange {
  return { min: Number.POSITIVE_INFINITY, max: -1 };
}

function touch(range: DirtyRange, slot: number): void {
  if (slot < range.min) range.min = slot;
  if (slot > range.max) range.max = slot;
}

function isDirty(range: DirtyRange): boolean {
  return range.max >= 0;
}

function resetRange(range: DirtyRange): void {
  range.min = Number.POSITIVE_INFINITY;
  range.max = -1;
}

export class InstancedMeshSync<K> {
  /** Stable parent for the (replaceable) instanced mesh; add this to the scene once. */
  readonly object = new Group();
  readonly allocator: InstancedSlotAllocator<K>;

  private readonly options: InstancedMeshSyncOptions;
  private readonly attributeSizes: ReadonlyArray<readonly [string, number]>;
  private currentMesh: InstancedMesh;
  private derivedGeometry: BufferGeometry | undefined;
  private meshCapacity: number;
  private matrixRange = newRange();
  private colorRange = newRange();
  private attributeRanges = new Map<string, DirtyRange>();
  private boundsDirty = false;
  private publishedCount = -1;
  private disposed = false;
  private reallocations = 0;

  constructor(options: InstancedMeshSyncOptions) {
    this.options = options;
    this.attributeSizes = Object.entries(options.attributes ?? {});
    for (const [name] of this.attributeSizes) this.attributeRanges.set(name, newRange());
    this.allocator = new InstancedSlotAllocator<K>({ chunkSize: options.chunkSize ?? DEFAULT_CHUNK_SIZE });
    this.meshCapacity = this.allocator.capacity;
    this.currentMesh = this.createMesh(this.meshCapacity, undefined);
    this.object.name = options.name ?? "InstancedMeshSync";
    this.object.add(this.currentMesh);
  }

  /** The current `InstancedMesh`. Changes identity when capacity changes; do not cache it across `upsert` calls. */
  get mesh(): InstancedMesh {
    return this.currentMesh;
  }

  get count(): number {
    return this.allocator.count;
  }

  get capacity(): number {
    return this.meshCapacity;
  }

  /** How many times the mesh had to be recreated for capacity (diagnostics / tests). */
  get reallocationCount(): number {
    return this.reallocations;
  }

  has(id: K): boolean {
    return this.allocator.has(id);
  }

  /**
   * Adds `id` or updates the provided fields of an existing instance. A new instance starts with an identity matrix,
   * white colour and zeroed custom attributes for anything not provided. Returns `true` when any buffer changed.
   */
  upsert(id: K, data: InstanceData = {}): boolean {
    this.assertLive();
    const { slot, added } = this.allocator.add(id);
    let changed = false;
    if (added) {
      this.ensureCapacity();
      changed = this.writeDefaults(slot);
    }
    if (data.matrix && this.writeMatrix(slot, data.matrix)) changed = true;
    if (data.color && this.writeColor(slot, data.color)) changed = true;
    if (data.attributes) {
      for (const [name, values] of Object.entries(data.attributes)) {
        if (this.writeAttribute(slot, name, values)) changed = true;
      }
    }
    return changed || added;
  }

  /** Removes `id` by moving the last instance into its slot. Returns `false` when `id` is unknown. */
  remove(id: K): boolean {
    this.assertLive();
    const removal = this.allocator.remove(id);
    if (!removal) return false;
    if (removal.movedFromSlot !== undefined) this.copySlot(removal.movedFromSlot, removal.slot);
    this.boundsDirty = true;
    return true;
  }

  /** Removes every instance (capacity is trimmed on the next `flush`). */
  clear(): void {
    this.assertLive();
    if (this.allocator.count === 0) return;
    this.allocator.clear();
    this.boundsDirty = true;
  }

  /** Reads back the matrix of `id` (for tests/debugging). */
  getMatrix(id: K, target = new Matrix4()): Matrix4 | undefined {
    const slot = this.allocator.slotOf(id);
    return slot === undefined ? undefined : target.fromArray(this.currentMesh.instanceMatrix.array, slot * 16);
  }

  getColor(id: K, target = new Color()): Color | undefined {
    const slot = this.allocator.slotOf(id);
    const colorAttribute = this.currentMesh.instanceColor;
    return slot === undefined || !colorAttribute ? undefined : target.fromArray(colorAttribute.array, slot * 3);
  }

  getAttribute(id: K, name: string): number[] | undefined {
    const slot = this.allocator.slotOf(id);
    const attribute = this.attributeOf(name);
    if (slot === undefined || !attribute) return undefined;
    return Array.from(attribute.array.subarray(slot * attribute.itemSize, (slot + 1) * attribute.itemSize));
  }

  /**
   * Publishes pending changes to the mesh: trims capacity, sets `count`, flags only the dirty buffer ranges for upload
   * and refreshes the bounding sphere when matrices changed. Returns `true` when anything visible changed (callers
   * use this to `invalidate()` an on-demand render loop).
   */
  flush(): boolean {
    this.assertLive();
    let changed = false;
    if (this.allocator.trim() && this.allocator.capacity !== this.meshCapacity) {
      this.reallocate(this.allocator.capacity);
      changed = true;
    }
    const mesh = this.currentMesh;
    if (mesh.count !== this.allocator.count) {
      mesh.count = this.allocator.count;
      mesh.visible = mesh.count > 0;
      changed = true;
    }
    if (this.publishedCount !== mesh.count) {
      this.publishedCount = mesh.count;
      this.boundsDirty = true;
    }

    changed = this.publishRange(mesh.instanceMatrix, this.matrixRange, 16) || changed;
    if (mesh.instanceColor) changed = this.publishRange(mesh.instanceColor, this.colorRange, 3) || changed;
    for (const [name, size] of this.attributeSizes) {
      const attribute = this.attributeOf(name);
      if (attribute) changed = this.publishRange(attribute, this.attributeRanges.get(name)!, size) || changed;
    }

    if (this.boundsDirty) {
      if (mesh.count > 0) mesh.computeBoundingSphere();
      else mesh.boundingSphere = null;
      this.boundsDirty = false;
      changed = true;
    }
    return changed;
  }

  /** Disposes the mesh (freeing its GPU buffers) and any derived geometry. Injected geometry/material stay alive. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.object.remove(this.currentMesh);
    this.currentMesh.dispose();
    this.derivedGeometry?.dispose();
    this.derivedGeometry = undefined;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private assertLive(): void {
    if (this.disposed) throw new Error("InstancedMeshSync is disposed");
  }

  private attributeOf(name: string): InstancedBufferAttribute | undefined {
    return this.derivedGeometry?.getAttribute(name) as InstancedBufferAttribute | undefined;
  }

  private ensureCapacity(): void {
    if (this.allocator.capacity > this.meshCapacity) this.reallocate(this.allocator.capacity);
  }

  private createMesh(capacity: number, previous: InstancedMesh | undefined): InstancedMesh {
    const { geometry, material, tracker } = this.options;
    let meshGeometry = geometry;
    if (this.attributeSizes.length > 0) {
      const derived = new BufferGeometry();
      derived.index = geometry.index;
      for (const [name, attribute] of Object.entries(geometry.attributes)) derived.setAttribute(name, attribute);
      derived.groups = geometry.groups.map((group) => ({ ...group }));
      derived.boundingSphere = geometry.boundingSphere?.clone() ?? null;
      derived.boundingBox = geometry.boundingBox?.clone() ?? null;
      for (const [name, size] of this.attributeSizes) {
        const attribute = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
        const old = this.derivedGeometry?.getAttribute(name);
        if (old) attribute.array.set((old.array as Float32Array).subarray(0, Math.min(old.array.length, attribute.array.length)));
        attribute.setUsage(DynamicDrawUsage);
        derived.setAttribute(name, attribute);
      }
      tracker?.trackGeometry(derived);
      meshGeometry = derived;
      this.derivedGeometry?.dispose();
      this.derivedGeometry = derived;
    }

    const mesh = new InstancedMesh(meshGeometry, material, capacity);
    mesh.name = this.options.name ?? "InstancedMeshSync";
    mesh.count = previous ? this.allocator.count : 0;
    mesh.visible = mesh.count > 0;
    if (previous) {
      const used = Math.min(this.allocator.count, capacity);
      mesh.instanceMatrix.array.set(previous.instanceMatrix.array.subarray(0, used * 16));
      if (previous.instanceColor) {
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
        mesh.instanceColor.array.set(previous.instanceColor.array.subarray(0, used * 3));
      }
    } else if (this.options.colors) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.instanceColor?.setUsage(DynamicDrawUsage);
    this.options.configureMesh?.(mesh);
    tracker?.trackMesh(mesh);
    return mesh;
  }

  private reallocate(capacity: number): void {
    const previous = this.currentMesh;
    const next = this.createMesh(capacity, previous);
    this.object.remove(previous);
    previous.dispose();
    this.object.add(next);
    this.currentMesh = next;
    this.meshCapacity = capacity;
    this.reallocations += 1;
    // Fresh buffers: everything must upload once.
    this.matrixRange = { min: 0, max: Math.max(0, this.allocator.count - 1) };
    if (this.allocator.count === 0) resetRange(this.matrixRange);
    if (next.instanceColor) this.colorRange = { min: 0, max: Math.max(0, this.allocator.count - 1) };
    for (const range of this.attributeRanges.values()) {
      range.min = 0;
      range.max = Math.max(0, this.allocator.count - 1);
      if (this.allocator.count === 0) resetRange(range);
    }
    this.boundsDirty = true;
    this.publishedCount = -1;
  }

  private writeDefaults(slot: number): boolean {
    let changed = this.writeMatrix(slot, IDENTITY, true);
    if (this.currentMesh.instanceColor) changed = this.writeColor(slot, WHITE, true) || changed;
    for (const [name, size] of this.attributeSizes) {
      changed = this.writeAttribute(slot, name, new Array<number>(size).fill(0), true) || changed;
    }
    return changed;
  }

  private writeMatrix(slot: number, matrix: Matrix4, force = false): boolean {
    const array = this.currentMesh.instanceMatrix.array as Float32Array;
    const offset = slot * 16;
    if (!force && sameValues(array, offset, matrix.elements, 16)) return false;
    matrix.toArray(array, offset);
    touch(this.matrixRange, slot);
    this.boundsDirty = true;
    return true;
  }

  private writeColor(slot: number, color: Color, force = false): boolean {
    const mesh = this.currentMesh;
    if (!mesh.instanceColor) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(this.meshCapacity * 3).fill(1), 3);
      mesh.instanceColor.setUsage(DynamicDrawUsage);
      this.colorRange = { min: 0, max: Math.max(0, this.meshCapacity - 1) };
    }
    const array = mesh.instanceColor.array as Float32Array;
    const offset = slot * 3;
    if (
      !force &&
      array[offset] === Math.fround(color.r) &&
      array[offset + 1] === Math.fround(color.g) &&
      array[offset + 2] === Math.fround(color.b)
    ) {
      return false;
    }
    color.toArray(array, offset);
    touch(this.colorRange, slot);
    return true;
  }

  private writeAttribute(slot: number, name: string, values: ArrayLike<number>, force = false): boolean {
    const attribute = this.attributeOf(name);
    if (!attribute) throw new Error(`InstancedMeshSync: unknown instance attribute "${name}"`);
    const size = attribute.itemSize;
    if (values.length < size) throw new Error(`InstancedMeshSync: attribute "${name}" needs ${size} values`);
    const array = attribute.array as Float32Array;
    const offset = slot * size;
    if (!force && sameValues(array, offset, values, size)) return false;
    for (let i = 0; i < size; i += 1) array[offset + i] = values[i]!;
    touch(this.attributeRanges.get(name)!, slot);
    return true;
  }

  private copySlot(from: number, to: number): void {
    const mesh = this.currentMesh;
    const matrices = mesh.instanceMatrix.array as Float32Array;
    matrices.copyWithin(to * 16, from * 16, from * 16 + 16);
    touch(this.matrixRange, to);
    if (mesh.instanceColor) {
      (mesh.instanceColor.array as Float32Array).copyWithin(to * 3, from * 3, from * 3 + 3);
      touch(this.colorRange, to);
    }
    for (const [name, size] of this.attributeSizes) {
      const attribute = this.attributeOf(name)!;
      (attribute.array as Float32Array).copyWithin(to * size, from * size, from * size + size);
      touch(this.attributeRanges.get(name)!, to);
    }
  }

  private publishRange(attribute: InstancedBufferAttribute, range: DirtyRange, itemSize: number): boolean {
    if (!isDirty(range)) return false;
    // Slots at or beyond `count` are not drawn, so they never need uploading.
    const max = Math.min(range.max, Math.max(this.allocator.count - 1, -1));
    if (max >= range.min) {
      // The renderer clears `updateRanges` once it uploads; merge with a not-yet-uploaded range from an earlier flush.
      let start = range.min * itemSize;
      let end = (max + 1) * itemSize;
      for (const pending of attribute.updateRanges) {
        start = Math.min(start, pending.start);
        end = Math.max(end, pending.start + pending.count);
      }
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(start, end - start);
      attribute.needsUpdate = true;
    }
    resetRange(range);
    return max >= range.min;
  }
}

function sameValues(target: ArrayLike<number>, offset: number, values: ArrayLike<number>, length: number): boolean {
  for (let i = 0; i < length; i += 1) {
    // Buffers are float32; compare against the value as it would be stored.
    if (target[offset + i] !== Math.fround(values[i]!)) return false;
  }
  return true;
}
