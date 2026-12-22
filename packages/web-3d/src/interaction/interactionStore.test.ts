import type { RackSpecId } from "@datacenter-tycoon/game-logic";
import { describe, expect, it, vi } from "vitest";
import { createInteractionStore, PICK_FIRST_MESSAGE } from "./interactionStore";

describe("interaction store", () => {
  it("notifies on change only, and diffs hover by identity key", () => {
    const store = createInteractionStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.setHover({ kind: "slot", datacenterId: "a", row: 0, position: 1 });
    store.setHover({ kind: "slot", datacenterId: "a", row: 0, position: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    store.setHover(null);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("arming clears the rack selection; selecting stops building; select(null) does not", () => {
    const store = createInteractionStore();
    const rack = { kind: "rack", datacenterId: "a", rackId: "r", row: 0, position: 0 } as const;
    store.select(rack);
    store.arm("a", "C1" as RackSpecId);
    expect(store.get()).toMatchObject({ build: { datacenterId: "a", specId: "C1" }, selection: null });
    store.select(null);
    expect(store.get().build).not.toBeNull();
    store.select(rack);
    expect(store.get()).toMatchObject({ build: null, selection: rack });
  });

  it("switches the armed type and disarms; arming the same type or disarming twice does not notify", () => {
    const store = createInteractionStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.disarm();
    expect(listener).not.toHaveBeenCalled();
    store.arm("a", "C1" as RackSpecId);
    store.arm("a", "C1" as RackSpecId);
    expect(listener).toHaveBeenCalledTimes(1);
    store.setNotice("Slot is already occupied");
    store.arm("a", "M1" as RackSpecId);
    expect(store.get()).toMatchObject({ build: { specId: "M1" }, notice: null });
    store.disarm();
    expect(store.get().build).toBeNull();
  });

  it("asks to pick a rack with a notice and a new attention number each time, which a reset keeps", () => {
    const store = createInteractionStore();
    store.askToPickRack();
    store.askToPickRack();
    expect(store.get()).toMatchObject({ notice: PICK_FIRST_MESSAGE, attention: 2 });
    store.reset();
    expect(store.get()).toMatchObject({ notice: null, attention: 2 });
  });

  it("hands placement requests to the listener until it unsubscribes; a confirmation clears the notice and records it", () => {
    const store = createInteractionStore();
    const listener = vi.fn();
    const request = { datacenterId: "a", specId: "C1" as RackSpecId, row: 1, position: 2 } as const;
    store.requestPlacement(request); // nobody listens: dropped
    const unsubscribe = store.onPlacementRequest(listener);
    store.requestPlacement(request);
    expect(listener).toHaveBeenCalledExactlyOnceWith(request);
    unsubscribe();
    store.requestPlacement(request);
    expect(listener).toHaveBeenCalledTimes(1);
    store.setNotice("DC power cap exceeded");
    store.confirmPlacement(request);
    expect(store.get()).toMatchObject({ notice: null, placed: request });
    store.disarm(); // nothing armed: the record stays
    store.arm("a", "C1" as RackSpecId);
    expect(store.get().placed).toBeNull();
  });

  it("keeps a move across scene resets unless told otherwise, and always stops building", () => {
    const store = createInteractionStore();
    store.arm("a", "C1" as RackSpecId);
    store.beginMove("a", "r", "map");
    store.setHover({ kind: "datacenter", datacenterId: "b" });
    store.reset({ keepMove: true });
    expect(store.get().move).toMatchObject({ sourceDcId: "a", placementId: "r" });
    expect(store.get().hover).toBeNull();
    expect(store.get().build).toBeNull();
    store.reset();
    expect(store.get().move).toBeNull();
  });
});
