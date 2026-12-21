/**
 * In-world label layer (#145): a small, fixed pool of DOM labels projected from world positions to screen.
 *
 * - No per-rack DOM: at most `capacity` labels exist (default 48), chosen by priority when there are more candidates.
 * - `setLabels` runs when *data* changes (text, class, which labels exist); `update` runs when the *camera* changes
 *   (projection + clipping). Neither does anything when called again with identical inputs.
 * - Labels never overlap the HUD: a label whose anchor falls outside the viewport, behind the camera, or inside any
 *   registered occluder rectangle (HUD panels, the top bar, dialogs) is hidden rather than drawn under them.
 * - The projection / clipping math (`projectLabels`) is separate from the DOM writes so it can be measured on its own
 *   (< 1 ms for thousands of labels) and DOM writes only happen for labels whose rounded screen position changed.
 */
import { Vector3, type Camera } from "three";
import { estimateLabelWidth, resolveLabelOverlaps, type LabelBox } from "./labelCollisions";

export type LabelKind = "region" | "datacenter" | "alert";
export type LabelTone = "info" | "warn" | "danger";

export interface LabelSpec {
  /** Stable identity: the same id keeps its DOM element between data updates. */
  id: string;
  kind: LabelKind;
  text: string;
  /** World position the label is anchored to (its bottom centre). */
  x: number;
  y: number;
  z: number;
  /** Higher wins when more labels exist than the pool holds. */
  priority?: number;
  tone?: LabelTone;
  /**
   * Opt in to collision avoidance (`resolveLabelOverlaps`): the label is nudged up, switched to `compactText` or hidden
   * rather than drawn on top of a higher-priority label that also opted in. Used by the dense world-map labels.
   */
  avoidOverlap?: boolean;
  /** Shorter text (e.g. the code without the city) used when the full label would collide. */
  compactText?: string;
}

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LabelPlacement {
  visible: boolean;
  /** Screen position in CSS px relative to the layer. */
  x: number;
  y: number;
}

const scratch = new Vector3();
/** Approximate label box above the anchor, for clipping against the HUD. */
const LABEL_HALF_WIDTH = 60;
const LABEL_HEIGHT = 24;
/** Box height used by the collision resolver (18px line + 2×2px padding). */
const LABEL_BOX_HEIGHT = 22;

/** Projects `specs` to `out` (resized as needed) and applies the clip rules. Pure math: no DOM. */
export function projectLabels(
  specs: readonly Pick<LabelSpec, "x" | "y" | "z">[],
  camera: Camera,
  width: number,
  height: number,
  occluders: readonly ScreenRect[],
  out: LabelPlacement[],
  margin = 6,
): void {
  camera.updateMatrixWorld();
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    const placement = (out[i] ??= { visible: false, x: 0, y: 0 });
    scratch.set(spec.x, spec.y, spec.z).project(camera);
    const x = (scratch.x * 0.5 + 0.5) * width;
    const y = (-scratch.y * 0.5 + 0.5) * height;
    let visible = scratch.z > -1 && scratch.z < 1 && x >= margin && x <= width - margin && y >= margin && y <= height - margin;
    if (visible) {
      for (let k = 0; k < occluders.length; k++) {
        const r = occluders[k]!;
        // The label box sits above its anchor (≈ LABEL_WIDTH × LABEL_HEIGHT): hide it if that box touches the occluder.
        if (x + LABEL_HALF_WIDTH >= r.left && x - LABEL_HALF_WIDTH <= r.right && y >= r.top && y - LABEL_HEIGHT <= r.bottom) {
          visible = false;
          break;
        }
      }
    }
    placement.visible = visible;
    placement.x = x;
    placement.y = y;
  }
  out.length = specs.length;
}

interface PooledLabel {
  el: HTMLElement;
  id: string | null;
  text: string;
  className: string;
  shown: boolean;
  px: number;
  py: number;
  /** The text currently in the element (the full text, or the compact text when a collision swapped it). */
  shownText: string;
}

export interface LabelLayerOptions {
  /** Pool size: the maximum number of labels on screen at once. */
  capacity?: number;
  /** CSS class applied to every label (the host stylesheet). */
  className?: string;
}

export class LabelLayer {
  private readonly pool: PooledLabel[] = [];
  private active: LabelSpec[] = [];
  private placements: LabelPlacement[] = [];
  private occluders: readonly ScreenRect[] = [];
  private dataKey = "";
  private lastCameraKey = "";
  private readonly baseClass: string;
  /** DOM mutations since creation (tests / perf: a steady camera must not touch the DOM). */
  domWrites = 0;

  constructor(private readonly container: HTMLElement, options: LabelLayerOptions = {}) {
    const capacity = options.capacity ?? 48;
    this.baseClass = options.className ?? "";
    const doc = container.ownerDocument;
    for (let i = 0; i < capacity; i++) {
      const el = doc.createElement("div");
      el.setAttribute("aria-hidden", "true");
      el.style.display = "none";
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      el.style.willChange = "transform";
      container.appendChild(el);
      this.pool.push({ el, id: null, text: "", className: "", shown: false, px: NaN, py: NaN, shownText: "" });
    }
  }

  get capacity(): number {
    return this.pool.length;
  }

  /** Labels currently assigned to pool elements (visible or clipped). */
  get labels(): readonly LabelSpec[] {
    return this.active;
  }

  get visibleCount(): number {
    return this.pool.reduce((count, label) => count + (label.shown ? 1 : 0), 0);
  }

  /** The DOM elements of the pool, for tests. */
  get elements(): readonly HTMLElement[] {
    return this.pool.map((label) => label.el);
  }

  /** Occluder rectangles in layer coordinates (HUD panels). Forces the next `update` to re-clip. */
  setOccluders(rects: readonly ScreenRect[]): void {
    this.occluders = rects;
    this.lastCameraKey = "";
  }

  /** Replaces the label set. Cheap no-op when the (id, text, tone) content and positions are unchanged. */
  setLabels(specs: readonly LabelSpec[]): void {
    const chosen = specs.length > this.pool.length ? [...specs].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)).slice(0, this.pool.length) : specs;
    const key = chosen.map((s) => `${s.id}|${s.kind}|${s.text}|${s.tone ?? ""}|${s.compactText ?? ""}|${s.avoidOverlap ? 1 : 0}|${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)}`).join("\n");
    if (key === this.dataKey) return;
    this.dataKey = key;
    this.active = [...chosen];
    this.lastCameraKey = "";
    // Keep an element with the same id where it was so text nodes are not rewritten and positions do not jump.
    const byId = new Map(this.pool.filter((label) => label.id !== null).map((label) => [label.id!, label] as const));
    const assigned = new Set<PooledLabel>();
    const slots: (PooledLabel | undefined)[] = chosen.map((spec) => {
      const existing = byId.get(spec.id);
      if (existing) assigned.add(existing);
      return existing;
    });
    const free = this.pool.filter((label) => !assigned.has(label));
    const order: PooledLabel[] = slots.map((slot) => slot ?? free.shift()!);
    chosen.forEach((spec, i) => {
      const label = order[i]!;
      label.id = spec.id;
      if (label.el.dataset.labelId !== spec.id) label.el.dataset.labelId = spec.id; // for hit-testing (labelHit.ts)
      if (label.text !== spec.text) {
        label.el.textContent = spec.text;
        label.text = spec.text;
        label.shownText = spec.text;
        this.domWrites++;
      }
      const variant = `${spec.kind}:${spec.tone ?? "info"}`;
      if (label.className !== variant) {
        label.el.className = this.baseClass;
        label.el.dataset.kind = spec.kind;
        label.el.dataset.tone = spec.tone ?? "info";
        label.className = variant;
        this.domWrites++;
      }
    });
    // `order` is parallel to `active`; unused pool elements are hidden.
    this.orderedPool = order;
    for (const label of this.pool) {
      if (!order.includes(label)) {
        label.id = null;
        delete label.el.dataset.labelId;
        if (label.shown) this.hide(label);
      }
    }
  }

  private orderedPool: PooledLabel[] = [];

  /**
   * Projects every active label and updates the DOM for those whose screen position or visibility changed.
   * `cameraKey` (e.g. the camera matrix elements) lets a caller skip the work entirely when nothing moved.
   */
  update(camera: Camera, width: number, height: number): void {
    const cameraKey = `${width}x${height}|${camera.matrixWorld.elements.join(",")}|${(camera as { zoom?: number }).zoom ?? 1}`;
    if (cameraKey === this.lastCameraKey) return;
    this.lastCameraKey = cameraKey;
    projectLabels(this.active, camera, width, height, this.occluders, this.placements);
    const collisions = this.resolveCollisions(width, height);
    for (let i = 0; i < this.active.length; i++) {
      const label = this.orderedPool[i]!;
      const placement = this.placements[i]!;
      const resolved = collisions.get(i);
      if (resolved) {
        placement.visible = resolved.visible;
        placement.x = resolved.x;
        placement.y = resolved.y;
        const wanted = resolved.compact ? this.active[i]!.compactText ?? label.text : label.text;
        if (label.shownText !== wanted) {
          label.el.textContent = wanted;
          label.shownText = wanted;
          this.domWrites++;
        }
      }
      if (!placement.visible) {
        if (label.shown) this.hide(label);
        continue;
      }
      const px = Math.round(placement.x);
      const py = Math.round(placement.y);
      if (!label.shown) {
        label.el.style.display = "";
        label.shown = true;
        this.domWrites++;
      }
      if (px !== label.px || py !== label.py) {
        label.el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -100%)`;
        label.px = px;
        label.py = py;
        this.domWrites++;
      }
    }
  }

  /** Collision avoidance for the labels that opted in (`avoidOverlap`) and are currently on screen; keyed by active index. */
  private resolveCollisions(width: number, height: number): Map<number, { visible: boolean; x: number; y: number; compact: boolean }> {
    const out = new Map<number, { visible: boolean; x: number; y: number; compact: boolean }>();
    const boxes: LabelBox[] = [];
    const indices: number[] = [];
    this.active.forEach((spec, i) => {
      const placement = this.placements[i]!;
      if (!spec.avoidOverlap) return;
      if (!placement.visible) {
        // Hidden by the clip rules: restore the full text for when it comes back.
        out.set(i, { visible: false, x: placement.x, y: placement.y, compact: false });
        return;
      }
      boxes.push({
        id: spec.id,
        x: placement.x,
        y: placement.y,
        width: estimateLabelWidth(spec.text),
        height: LABEL_BOX_HEIGHT,
        compactWidth: spec.compactText !== undefined ? estimateLabelWidth(spec.compactText) : undefined,
        priority: spec.priority,
      });
      indices.push(i);
    });
    if (boxes.length > 0) {
      resolveLabelOverlaps(boxes, { width, height }).forEach((resolved, k) => {
        out.set(indices[k]!, { visible: resolved.visible, x: resolved.x, y: resolved.y, compact: resolved.compact });
      });
    }
    return out;
  }

  dispose(): void {
    for (const label of this.pool) label.el.remove();
    this.pool.length = 0;
    this.active = [];
    this.orderedPool = [];
  }

  private hide(label: PooledLabel): void {
    label.el.style.display = "none";
    label.shown = false;
    label.px = NaN;
    label.py = NaN;
    this.domWrites++;
  }
}
