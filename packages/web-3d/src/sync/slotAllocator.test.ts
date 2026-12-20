import { describe, expect, it } from "vitest";
import { InstancedSlotAllocator } from "./slotAllocator.js";

describe("InstancedSlotAllocator", () => {
  it("assigns dense slots and is idempotent per id", () => {
    const allocator = new InstancedSlotAllocator<string>({ chunkSize: 4 });
    expect(allocator.add("a")).toEqual({ slot: 0, added: true });
    expect(allocator.add("b")).toEqual({ slot: 1, added: true });
    expect(allocator.add("a")).toEqual({ slot: 0, added: false });
    expect(allocator.count).toBe(2);
    expect(allocator.slotOf("b")).toBe(1);
    expect(allocator.idAt(1)).toBe("b");
    expect(allocator.has("c")).toBe(false);
    expect(allocator.slotOf("c")).toBeUndefined();
    expect([...allocator.ids()]).toEqual(["a", "b"]);
  });

  it("removes by swapping the last instance into the hole", () => {
    const allocator = new InstancedSlotAllocator<string>({ chunkSize: 4 });
    for (const id of ["a", "b", "c", "d"]) allocator.add(id);
    expect(allocator.remove("b")).toEqual({ slot: 1, movedId: "d", movedFromSlot: 3 });
    expect(allocator.slotOf("d")).toBe(1);
    expect(allocator.idAt(1)).toBe("d");
    expect(allocator.idAt(3)).toBeUndefined();
    expect(allocator.count).toBe(3);
    // Removing the last slot moves nothing.
    expect(allocator.remove("c")).toEqual({ slot: 2, movedId: undefined, movedFromSlot: undefined });
    expect(allocator.remove("missing")).toBeUndefined();
    expect(allocator.count).toBe(2);
  });

  it("keeps slots dense under random add/remove churn", () => {
    const allocator = new InstancedSlotAllocator<number>({ chunkSize: 8 });
    const live = new Set<number>();
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let step = 0; step < 2000; step += 1) {
      const id = Math.floor(next() * 120);
      if (live.has(id) && next() < 0.5) {
        allocator.remove(id);
        live.delete(id);
      } else {
        allocator.add(id);
        live.add(id);
      }
      expect(allocator.count).toBe(live.size);
    }
    const slots = [...live].map((id) => allocator.slotOf(id)!).sort((a, b) => a - b);
    expect(slots).toEqual(Array.from({ length: live.size }, (_, index) => index));
    for (const id of live) expect(allocator.idAt(allocator.slotOf(id)!)).toBe(id);
  });

  it("grows capacity in whole chunks", () => {
    const allocator = new InstancedSlotAllocator<number>({ chunkSize: 4, initialCapacity: 1 });
    expect(allocator.capacity).toBe(4);
    for (let id = 0; id < 4; id += 1) allocator.add(id);
    expect(allocator.capacity).toBe(4);
    allocator.add(4);
    expect(allocator.capacity).toBe(8);
    for (let id = 5; id < 9; id += 1) allocator.add(id);
    expect(allocator.capacity).toBe(12);
  });

  it("trims only with two spare chunks (hysteresis) and never below the live count", () => {
    const allocator = new InstancedSlotAllocator<number>({ chunkSize: 4 });
    for (let id = 0; id < 20; id += 1) allocator.add(id);
    expect(allocator.capacity).toBe(20);
    for (let id = 19; id >= 14; id -= 1) allocator.remove(id);
    expect(allocator.trim()).toBe(false); // one spare chunk is tolerated
    for (let id = 13; id >= 4; id -= 1) allocator.remove(id);
    expect(allocator.count).toBe(4);
    expect(allocator.trim()).toBe(true);
    expect(allocator.capacity).toBe(8);
    expect(allocator.trim()).toBe(false);
  });

  it("clears and uses defaults", () => {
    const allocator = new InstancedSlotAllocator<string>();
    expect(allocator.chunkSize).toBe(256);
    expect(allocator.capacity).toBe(256);
    allocator.add("a");
    allocator.clear();
    expect(allocator.count).toBe(0);
    expect(allocator.has("a")).toBe(false);
  });
});
