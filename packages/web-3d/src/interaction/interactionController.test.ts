import { Group, PerspectiveCamera, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import { createEmitter, type ScreenSelectEvent } from "../engine/inputEvents";
import type { SceneRoute } from "../engine/types";
import { createInteractionStore } from "./interactionStore";
import { InteractionController, type InteractionEngine } from "./interactionController";

function setup(options: { blocked?: boolean } = {}) {
  const select = createEmitter<ScreenSelectEvent>();
  const camera = new PerspectiveCamera();
  let route: SceneRoute | null = { scene: "hall", datacenterId: "dc-1" };
  const pick = vi.fn().mockReturnValue({ kind: "slot", datacenterId: "dc-1", row: 1, position: 1 });
  const module = { id: "hall", root: new Group(), pick, getDatacenter: () => null };
  const engine = { select, controller: { get activeModule() { return module; }, get route() { return route; } }, rig: { camera } } as unknown as InteractionEngine;
  const dom = document.createElement("div");
  const store = createInteractionStore();
  const actions = { navigate: vi.fn(), requestBuild: vi.fn() };
  const frames: (() => void)[] = [];
  const controller = new InteractionController({
    engine,
    domElement: dom,
    scene: new Scene(),
    store,
    actions,
    invalidate: vi.fn(),
    isInputBlocked: () => options.blocked ?? false,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => undefined,
  });
  const event = (x = 0, y = 0, pointerType: ScreenSelectEvent["pointerType"] = "mouse"): ScreenSelectEvent => ({ clientX: 0, clientY: 0, ndcX: x, ndcY: y, pointerType });
  return { controller, select, store, pick, dom, frames, event, setRoute: (r: SceneRoute) => (route = r), actions };
}

describe("InteractionController", () => {
  it("routes a click through the active scene's pick, and a tap works the same on touch", () => {
    const { select, store, pick, event } = setup();
    select.emit(event(0.25, -0.5));
    expect(pick).toHaveBeenCalledWith(0.25, -0.5, expect.anything());
    expect(store.get().placement).toMatchObject({ row: 1, position: 1 });
    store.closePlacement();
    select.emit(event(0, 0, "touch"));
    expect(store.get().placement).not.toBeNull();
    expect(store.get().hover).toBeNull(); // no hover on touch
  });

  it("ignores clicks while a modal dialog is open", () => {
    const { select, store, pick, event } = setup({ blocked: true });
    select.emit(event());
    expect(pick).not.toHaveBeenCalled();
    expect(store.get().placement).toBeNull();
  });

  it("throttles hover to one pick per animation frame and skips touch / dragging pointers", () => {
    const { store, pick, dom, frames } = setup();
    // jsdom has no PointerEvent: a MouseEvent of the same name carries the fields the controller reads.
    const pointer = (type: string, init: { pointerType?: string; buttons?: number } = {}) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: 10, clientY: 10, buttons: init.buttons ?? 0 });
      Object.defineProperty(e, "pointerType", { value: init.pointerType ?? "mouse" });
      dom.dispatchEvent(e);
    };
    const move = (init: { pointerType?: string; buttons?: number }) => pointer("pointermove", init);
    move({ pointerType: "mouse" });
    move({ pointerType: "mouse" });
    move({ pointerType: "mouse" });
    expect(frames).toHaveLength(1);
    frames.shift()!();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(store.get().hover).toMatchObject({ kind: "slot" });
    move({ pointerType: "touch" });
    expect(frames).toHaveLength(0);
    move({ pointerType: "mouse", buttons: 2 }); // right-drag pan clears hover
    expect(store.get().hover).toBeNull();
    pointer("pointerleave");
    expect(store.get().hover).toBeNull();
  });

  it("drops hover / selection / placement when the scene changes but keeps a move in progress", () => {
    const { controller, store, setRoute } = setup();
    controller.sync();
    store.openPlacement("dc-1", 0, 0);
    store.beginMove("dc-1", "r1", "map");
    setRoute({ scene: "district", regionId: "r" });
    controller.sync();
    expect(store.get().placement).toBeNull();
    expect(store.get().move).not.toBeNull();
  });

  it("stops listening after dispose", () => {
    const { controller, select, pick, event } = setup();
    controller.dispose();
    select.emit(event());
    expect(pick).not.toHaveBeenCalled();
  });
});
