import { Group, PerspectiveCamera, Scene } from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { navigateToScene } from "../engine/routes";
import { createEmitter, type ScreenSelectEvent } from "../engine/inputEvents";
import type { ScenePick } from "../engine/scenePick";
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
  const event = (x = 0, y = 0, pointerType: ScreenSelectEvent["pointerType"] = "mouse", clickCount: 1 | 2 = 1): ScreenSelectEvent => ({ clientX: 0, clientY: 0, ndcX: x, ndcY: y, pointerType, clickCount });
  return { controller, select, store, pick, dom, frames, event, setRoute: (r: SceneRoute) => (route = r), actions };
}

describe("InteractionController", () => {
  it("routes a click through the active scene's pick, and a tap works the same on touch", () => {
    const { select, store, pick, event } = setup();
    select.emit(event(0.25, -0.5));
    expect(pick).toHaveBeenCalledWith(0.25, -0.5, expect.anything(), expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }));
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

  it("a tapped infrastructure lot keeps its hover through the pointerleave a lifted finger fires; a mouse leaving clears it", () => {
    const { select, store, pick, dom, event } = setup();
    pick.mockReturnValue({ kind: "infrastructure", regionId: "r", lotId: "r:1:1", infrastructureKind: "power_station" });
    const leave = (pointerType: string) => {
      const e = new MouseEvent("pointerleave", { bubbles: true });
      Object.defineProperty(e, "pointerType", { value: pointerType });
      dom.dispatchEvent(e);
    };
    select.emit(event(0, 0, "touch"));
    expect(store.get().hover).toMatchObject({ kind: "infrastructure", lotId: "r:1:1" });
    leave("touch");
    expect(store.get().hover).toMatchObject({ kind: "infrastructure" });
    leave("mouse");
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

  describe("world: double-click / double-tap a region (#/region/<id>)", () => {
    function world(picks: (ScenePick | null)[], pickOverlay?: (x: number, y: number) => ScenePick | null) {
      const select = createEmitter<ScreenSelectEvent>();
      const queue = [...picks];
      const pick = vi.fn(() => queue.shift() ?? null);
      const module = { id: "world", root: new Group(), pick };
      const route: SceneRoute = { scene: "world" };
      const engine = { select, controller: { activeModule: module, route }, rig: { camera: new PerspectiveCamera() } } as unknown as InteractionEngine;
      const selected: (string | null)[] = [];
      const controller = new InteractionController({
        engine,
        domElement: document.createElement("div"),
        scene: new Scene(),
        store: createInteractionStore(),
        // The same wiring as `InteractionHost`: navigation is the real hash navigation the region panel uses.
        actions: { navigate: (r) => navigateToScene(r), requestBuild: vi.fn(), selectRegion: (id) => selected.push(id) },
        invalidate: vi.fn(),
        isInputBlocked: () => false,
        pickOverlay,
      });
      const emit = (clickCount: 1 | 2, pointerType: ScreenSelectEvent["pointerType"] = "mouse") =>
        select.emit({ clientX: 0, clientY: 0, ndcX: 0, ndcY: 0, pointerType, clickCount });
      return { controller, emit, selected, select };
    }
    const region = (regionId: string): ScenePick => ({ kind: "region", regionId });
    // jsdom applies a fragment navigation on a task: let `#/world` settle before the test navigates away from it.
    beforeEach(async () => {
      if (window.location.hash === "#/world") return;
      const changed = new Promise<void>((resolve) => window.addEventListener("hashchange", () => resolve(), { once: true }));
      window.location.hash = "#/world";
      await changed;
    });

    it("a single click only selects; a double on the same region navigates to its district", () => {
      const { emit, selected, controller } = world([region("us-west"), region("us-west")]);
      emit(1);
      expect(selected).toEqual(["us-west"]);
      expect(window.location.hash).toBe("#/world");
      emit(2);
      expect(window.location.hash).toBe("#/region/us-west");
      expect(selected).toEqual(["us-west"]);
      controller.dispose();
    });

    it("works for a double-tap on touch", () => {
      const { emit, controller } = world([region("eu-central"), region("eu-central")]);
      emit(1, "touch");
      emit(2, "touch");
      expect(window.location.hash).toBe("#/region/eu-central");
      controller.dispose();
    });

    it("two quick clicks on different regions (or on the ocean) do not open anything", () => {
      const { emit, selected, controller } = world([region("us-west"), region("eu-central"), null, null]);
      emit(1);
      emit(2);
      expect(window.location.hash).toBe("#/world");
      expect(selected).toEqual(["us-west", "eu-central"]);
      emit(1);
      emit(2);
      expect(window.location.hash).toBe("#/world");
      controller.dispose();
    });

    it("a region label (a DOM overlay) counts as its region: double-clicking the label opens it, even where the 3D pick misses", () => {
      const overlay = vi.fn((x: number) => (x < 100 ? region("ap_northeast") : null));
      const { select, selected, controller } = world([null, null], overlay);
      select.emit({ clientX: 40, clientY: 40, ndcX: 0, ndcY: 0, pointerType: "mouse", clickCount: 1 });
      expect(selected).toEqual(["ap_northeast"]);
      select.emit({ clientX: 41, clientY: 40, ndcX: 0, ndcY: 0, pointerType: "mouse", clickCount: 2 });
      expect(window.location.hash).toBe("#/region/ap_northeast");
      controller.dispose();
    });

    it("a double whose first click was never seen (clickCount 2 without a prior select on that region) does not open", () => {
      const { emit, controller } = world([region("us-west")]);
      emit(2);
      expect(window.location.hash).toBe("#/world");
      controller.dispose();
    });
  });
});
