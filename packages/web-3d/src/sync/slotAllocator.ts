/**
 * Id → slot allocator for one `InstancedMesh` (#99). Pure data structure, no three.js.
 *
 * Slots are always the dense range `[0, count)`. Removing an id moves the *last* live instance into the freed slot
 * (swap-with-last), so the free region is always the tail `[count, capacity)`. That is a free list with O(1)
 * allocate/free and no holes, which keeps `InstancedMesh.count` tight: draw cost follows live instances, not the
 * high-water mark.
 *
 * Capacity grows (and shrinks, with hysteresis) in whole chunks so the GPU buffers are reallocated rarely.
 */

export interface SlotRemoval<K> {
  /** The slot the removed id occupied; it now holds `movedId` (if any), otherwise it is free. */
  slot: number;
  /** The id that was relocated from the last slot into `slot`, or `undefined` when the removed id was last. */
  movedId: K | undefined;
  /** The slot `movedId` came from (the old last slot). */
  movedFromSlot: number | undefined;
}

export interface SlotAllocation {
  slot: number;
  /** `true` when the id was newly added (as opposed to already present). */
  added: boolean;
}

export interface SlotAllocatorOptions {
  /** Capacity granularity; every capacity is a multiple of this. Default 256. */
  chunkSize?: number;
  /** Initial capacity in instances (rounded up to a chunk). Default one chunk. */
  initialCapacity?: number;
}

export const DEFAULT_CHUNK_SIZE = 256;

export class InstancedSlotAllocator<K> {
  readonly chunkSize: number;
  private slotById = new Map<K, number>();
  private idBySlot: K[] = [];
  private currentCapacity: number;

  constructor(options: SlotAllocatorOptions = {}) {
    const chunk = Math.max(1, Math.floor(options.chunkSize ?? DEFAULT_CHUNK_SIZE));
    this.chunkSize = chunk;
    this.currentCapacity = this.roundUp(Math.max(options.initialCapacity ?? chunk, 1));
  }

  get count(): number {
    return this.idBySlot.length;
  }

  get capacity(): number {
    return this.currentCapacity;
  }

  has(id: K): boolean {
    return this.slotById.has(id);
  }

  slotOf(id: K): number | undefined {
    return this.slotById.get(id);
  }

  idAt(slot: number): K | undefined {
    return this.idBySlot[slot];
  }

  ids(): IterableIterator<K> {
    return this.slotById.keys();
  }

  /** Adds `id` (idempotent). Capacity grows by whole chunks when the tail is exhausted. */
  add(id: K): SlotAllocation {
    const existing = this.slotById.get(id);
    if (existing !== undefined) return { slot: existing, added: false };
    const slot = this.idBySlot.length;
    if (slot >= this.currentCapacity) this.currentCapacity = this.roundUp(slot + 1);
    this.idBySlot.push(id);
    this.slotById.set(id, slot);
    return { slot, added: true };
  }

  /** Removes `id`, relocating the last instance into its slot. Returns `undefined` when `id` is unknown. */
  remove(id: K): SlotRemoval<K> | undefined {
    const slot = this.slotById.get(id);
    if (slot === undefined) return undefined;
    const lastSlot = this.idBySlot.length - 1;
    this.slotById.delete(id);
    if (slot === lastSlot) {
      this.idBySlot.pop();
      return { slot, movedId: undefined, movedFromSlot: undefined };
    }
    const movedId = this.idBySlot[lastSlot]!;
    this.idBySlot[slot] = movedId;
    this.idBySlot.pop();
    this.slotById.set(movedId, slot);
    return { slot, movedId, movedFromSlot: lastSlot };
  }

  clear(): void {
    this.slotById.clear();
    this.idBySlot.length = 0;
  }

  /**
   * Shrinks capacity when at least two chunks are unused (hysteresis, so add/remove churn around a chunk boundary
   * does not reallocate every frame). Returns `true` when the capacity changed.
   */
  trim(): boolean {
    const wanted = this.roundUp(Math.max(this.count, 1));
    if (this.currentCapacity - wanted < this.chunkSize * 2) return false;
    this.currentCapacity = wanted + this.chunkSize;
    return true;
  }

  private roundUp(value: number): number {
    return Math.ceil(value / this.chunkSize) * this.chunkSize;
  }
}
