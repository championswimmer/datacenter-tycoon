/**
 * InteractionController (#141): the one place that turns pointer input into picks, hover, selection and highlights.
 * Plain TypeScript (no React); `InteractionHost` mounts one per canvas.
 *
 *   engine.select (click / tap) ─┐
 *   pointermove (mouse / pen)  ──┴→ active module `pick()` → routePick → InteractionStore
 *   engine.cancel (right click)  ──→ stop building
 *   InteractionStore + model     ──→ planHighlights → HighlightRenderer (slot frames, selection frame, ghost rack)
 *
 * In the hall the hover also follows the world under a resting pointer: when a rack is placed or the camera moves, the
 * same screen point is picked again, so the ghost never stays on a slot that is now filled or somewhere else.
 * Input is ignored while a modal dialog is open (the engine already stops camera input; here we also stop hover/picks).
 */
import type { Camera, Object3D } from "three";
import { isModalDialogOpen } from "../engine/inputBlock";
import type { Emitter, ScreenSelectEvent } from "../engine/inputEvents";
import type { SceneModule } from "../engine/sceneModule";
import { sceneRouteKey, type SceneId, type SceneRoute } from "../engine/types";
import { scenePickKey, type ScenePick } from "../engine/scenePick";
import type { RenderModel } from "../model/types";
import { clientToNdc } from "../engine/inputEvents";
import type { WorldRect } from "../scenes/district/districtGenerator";
import type { DistrictSceneModule } from "../scenes/district/districtScene";
import { liftHallRoof } from "../scenes/hall/hallCutaway";
import type { HallSceneModule } from "../scenes/hall/hallScene";
import { planHighlights, type HighlightContext } from "./highlightPlan";
import { HighlightRenderer } from "./highlights";
import type { InteractionStore } from "./interactionStore";
import type { SlotStatusCheck } from "./slotStatus";
import { routePick, type PickActions } from "./routePick";

/** The slice of `Engine` the controller needs (a structural type so tests can fake it). */
export interface InteractionEngine {
  readonly select: Emitter<ScreenSelectEvent>;
  readonly cancel: Emitter<void>;
  readonly controller: { readonly activeModule: SceneModule<never> | SceneModule<unknown> | null; readonly route: SceneRoute | null };
  readonly rig: { readonly camera: Camera };
}

export interface InteractionControllerOptions {
  engine: InteractionEngine;
  /** Receives pointer-move events for hover (the canvas). */
  domElement: HTMLElement;
  /** The three.js scene the highlight group is added to. */
  scene: Object3D;
  store: InteractionStore;
  actions: PickActions;
  /** Legality of the armed rack at a hovered slot (tints the ghost). */
  slotStatus: SlotStatusCheck;
  invalidate: () => void;
  isInputBlocked?: () => boolean;
  /**
   * World map only: resolves what a DOM overlay (a region label) shows at a client point. It wins over the 3D pick, so
   * clicking, hovering or double-clicking a label acts on its region just like its pin.
   */
  pickOverlay?: (clientX: number, clientY: number) => ScenePick | null;
  /** Schedules `callback` for the next animation frame (hover throttling); injectable for tests. */
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
}

export class InteractionController {
  readonly highlights = new HighlightRenderer();
  private model: RenderModel | undefined;
  private lastRouteKey = "";
  /** Pick key of the previous select; a double only counts when both selects hit the same target. */
  private lastSelectKey = "";
  private hoverFrame = 0;
  private pendingHover: { ndcX: number; ndcY: number; clientX: number; clientY: number } | null = null;
  /** Where a mouse / pen rests on the canvas, and the key of what it pointed at. */
  private pointer: { clientX: number; clientY: number; pickKey: string } | null = null;
  /** Hall: what was on screen at the last re-pick (model data and camera). */
  private viewStamp: readonly unknown[] = [];
  /** A rack that just appeared under a resting pointer: not outlined until the pointer moves. */
  private quietKey = "";
  private readonly unsubscribers: (() => void)[] = [];
  private readonly isBlocked: () => boolean;
  private readonly requestFrame: (callback: () => void) => number;
  private readonly cancelFrame: (handle: number) => void;
  private disposed = false;

  constructor(private readonly options: InteractionControllerOptions) {
    this.isBlocked = options.isInputBlocked ?? (() => isModalDialogOpen());
    this.requestFrame = options.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
    this.cancelFrame = options.cancelFrame ?? ((h) => window.cancelAnimationFrame(h));
    options.scene.add(this.highlights.object);
    this.unsubscribers.push(options.engine.select.subscribe((event) => this.onSelect(event)));
    this.unsubscribers.push(
      options.engine.cancel.subscribe(() => {
        if (!this.isBlocked()) options.store.disarm();
      }),
    );
    this.unsubscribers.push(options.store.subscribe(() => this.sync()));

    const el = options.domElement;
    const onMove = (event: PointerEvent): void => this.onPointerMove(event);
    // A finger lifting fires `pointerleave` right after the tap: it must not wipe the label a tapped infrastructure lot keeps up.
    const onLeave = (event: PointerEvent): void => {
      if (event.pointerType !== "touch") this.clearHover();
    };
    // The end of a right / middle drag: the hover was dropped while panning, pick again where the pointer is now.
    const onUp = (event: PointerEvent): void => {
      if (event.pointerType !== "touch" && event.button !== 0) this.onPointerMove(event);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointerleave", onLeave);
    this.unsubscribers.push(() => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
    });
  }

  get activeSceneId(): SceneId | null {
    return this.options.engine.controller.activeModule?.id ?? null;
  }

  setModel(model: RenderModel | undefined): void {
    if (this.model === model) return;
    this.model = model;
    this.sync();
  }

  /** `pickAt` for a pointer event: a world label under the pointer counts as its region. */
  private pickAtPointer(clientX: number, clientY: number, ndcX: number, ndcY: number): ScenePick | null {
    if (this.activeSceneId === "world") {
      const overlay = this.options.pickOverlay?.(clientX, clientY);
      if (overlay) return overlay;
    }
    return this.pickAt(ndcX, ndcY);
  }

  /** Resolve a screen point with the active scene's picker. */
  pickAt(ndcX: number, ndcY: number): ScenePick | null {
    const module = this.options.engine.controller.activeModule;
    if (!module?.pick) return null;
    const el = this.options.domElement;
    return module.pick(ndcX, ndcY, this.options.engine.rig.camera, { width: el.clientWidth, height: el.clientHeight });
  }

  /**
   * Re-plans the highlights from the store, the model and the active scene; also detects scene changes (which clear the
   * per-scene interaction state). Cheap enough to call every rendered frame.
   */
  sync(): void {
    if (this.disposed) return;
    const engine = this.options.engine;
    const route = engine.controller.route;
    const key = route ? sceneRouteKey(route) : "";
    if (key !== this.lastRouteKey) {
      const hadRoute = this.lastRouteKey !== "";
      this.lastRouteKey = key;
      // Leaving a scene drops its hover / selection / placement (a move in progress survives navigation) and any
      // half-finished double-click.
      if (hadRoute) {
        this.lastSelectKey = "";
        this.options.store.reset({ keepMove: true });
      }
    }
    if (liftHallRoof(this.options.store.get().build !== null)) this.options.invalidate();
    this.repickUnderPointer();
    const plan = planHighlights(this.options.store.get(), this.context());
    if (this.highlights.apply(plan)) this.options.invalidate();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.hoverFrame) this.cancelFrame(this.hoverFrame);
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.highlights.dispose();
    liftHallRoof(false);
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private context(): HighlightContext {
    const module = this.options.engine.controller.activeModule;
    const model = this.model;
    if (!module) return {};
    if (module.id === "hall") {
      const hall = module as unknown as HallSceneModule;
      const dc = hall.getDatacenter();
      if (!dc || !model) return {};
      const datacenterId = String(dc.id);
      return {
        hall: {
          datacenterId,
          grid: dc.grid,
          rackById: (id) => model.racks.get(id as never),
          slotStatus: (specId, row, position) => this.options.slotStatus(datacenterId, specId as never, row, position),
        },
      };
    }
    if (module.id === "district") {
      const layout = (module as unknown as DistrictSceneModule).getLayout();
      if (!layout) return {};
      const lots = new Map(layout.lots.map((lot) => [lot.datacenterId, lot.rect] as const));
      const lotRects = new Map<string, WorldRect>();
      for (const lot of layout.freeLots) lotRects.set(lot.lotId, lot.rect);
      for (const site of layout.infrastructure) lotRects.set(site.lotId, site.rect);
      const move = this.options.store.get().move;
      return { district: { lots, lotRects, legalTargets: new Set(move?.legalTargets ?? []) } };
    }
    return {};
  }

  private onSelect(event: ScreenSelectEvent): void {
    if (this.isBlocked()) {
      this.lastSelectKey = "";
      return;
    }
    const sceneId = this.activeSceneId;
    if (!sceneId) return;
    const pick = this.pickAtPointer(event.clientX, event.clientY, event.ndcX, event.ndcY);
    const store = this.options.store;
    // Double-click / double-tap = the engine saw two quick, near, gesture-free selects AND both hit the same target.
    const pickKey = scenePickKey(pick);
    const clickCount = event.clickCount === 2 && pickKey !== "" && pickKey === this.lastSelectKey ? 2 : 1;
    this.lastSelectKey = clickCount === 2 ? "" : pickKey;
    // Recorded before routing: a placement changes the hall, and the same point is then picked again.
    this.pointer = event.pointerType === "touch" ? null : { clientX: event.clientX, clientY: event.clientY, pickKey };
    this.quietKey = "";
    this.viewStamp = this.hallStamp() ?? this.viewStamp;
    routePick(pick, sceneId, store.get(), store, this.options.actions, clickCount);
    // A touch has no hover, except that a tapped infrastructure lot keeps its label up until the next tap.
    store.setHover(event.pointerType === "touch" && pick?.kind !== "infrastructure" ? null : pick);
  }

  private onPointerMove(event: PointerEvent): void {
    if (event.pointerType === "touch" || event.buttons !== 0) {
      if (event.buttons !== 0) this.clearHover();
      return;
    }
    const target = event.currentTarget as HTMLElement | null;
    const rect = (target ?? this.options.domElement).getBoundingClientRect();
    const [ndcX, ndcY] = clientToNdc(event.clientX, event.clientY, rect);
    this.pendingHover = { ndcX, ndcY, clientX: event.clientX, clientY: event.clientY };
    if (this.hoverFrame) return;
    this.hoverFrame = this.requestFrame(() => {
      this.hoverFrame = 0;
      const pending = this.pendingHover;
      this.pendingHover = null;
      if (!pending || this.disposed) return;
      if (this.isBlocked()) return this.clearHover();
      const pick = this.pickAtPointer(pending.clientX, pending.clientY, pending.ndcX, pending.ndcY);
      this.pointer = { clientX: pending.clientX, clientY: pending.clientY, pickKey: scenePickKey(pick) };
      this.quietKey = "";
      this.viewStamp = this.hallStamp() ?? this.viewStamp;
      this.options.store.setHover(pick);
    });
  }

  private clearHover(): void {
    this.pendingHover = null;
    this.pointer = null;
    this.options.store.setHover(null);
  }

  /** What a screen point means in the hall depends on these: the shown datacenter and the camera. */
  private hallStamp(): readonly unknown[] | null {
    const module = this.options.engine.controller.activeModule;
    if (module?.id !== "hall") return null;
    const { position, quaternion, projectionMatrix } = this.options.engine.rig.camera;
    return [
      (module as unknown as HallSceneModule).getDatacenter(),
      position.x,
      position.y,
      position.z,
      quaternion.y,
      quaternion.w,
      projectionMatrix.elements[0],
      projectionMatrix.elements[5],
    ];
  }

  /**
   * Hall only: a resting pointer still points somewhere after the world under it changed. Called every frame, so it only
   * compares the stamp, and picks (O(1)) when it differs.
   */
  private repickUnderPointer(): void {
    const stamp = this.hallStamp();
    if (!stamp || stamp.every((value, i) => value === this.viewStamp[i])) return;
    this.viewStamp = stamp;

    const pointer = this.pointer;
    const store = this.options.store;
    const { hover, build } = store.get();
    // Somebody else (the keyboard list) may own the hover by now: leave it alone.
    const ownKey = this.quietKey ? "" : (pointer?.pickKey ?? "");
    if (!pointer || scenePickKey(hover) !== ownKey || this.isBlocked()) return;
    const [ndcX, ndcY] = clientToNdc(pointer.clientX, pointer.clientY, this.options.domElement.getBoundingClientRect());
    const pick = this.pickAtPointer(pointer.clientX, pointer.clientY, ndcX, ndcY);
    const key = scenePickKey(pick);
    if (key === this.quietKey) return;
    // A rack that just appeared where the empty slot was: say nothing about it until the pointer moves.
    const appeared = build !== null && pick?.kind === "rack" && pointer.pickKey.startsWith("slot:");
    this.quietKey = appeared ? key : "";
    this.pointer = { ...pointer, pickKey: key };
    store.setHover(appeared ? null : pick);
  }
}
