import { describe, expect, it, vi } from "vitest";
import { createInteractionStore } from "./interactionStore";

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

  it("walks the placement flow: open → preview → close", () => {
    const store = createInteractionStore();
    store.select({ kind: "rack", datacenterId: "a", rackId: "r", row: 0, position: 0 });
    store.openPlacement("a", 1, 2);
    expect(store.get().selection).toBeNull();
    expect(store.get().placement).toEqual({ datacenterId: "a", row: 1, position: 2, previewSpecId: null, previewLegal: true });
    store.previewSpec("C1", false);
    expect(store.get().placement).toMatchObject({ previewSpecId: "C1", previewLegal: false });
    store.closePlacement();
    expect(store.get().placement).toBeNull();
    store.previewSpec("C1"); // no placement: ignored
    expect(store.get().placement).toBeNull();
  });

  it("keeps a move across scene resets unless told otherwise", () => {
    const store = createInteractionStore();
    store.beginMove("a", "r", "map");
    store.setHover({ kind: "datacenter", datacenterId: "b" });
    store.reset({ keepMove: true });
    expect(store.get().move).toMatchObject({ sourceDcId: "a", placementId: "r" });
    expect(store.get().hover).toBeNull();
    store.reset();
    expect(store.get().move).toBeNull();
  });
});
