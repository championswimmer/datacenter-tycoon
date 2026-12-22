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
import { Vector3, type Camera, type OrthographicCamera } from "three";
import { estimateLabelWidth, resolveLabelOverlaps, type LabelBox, type ResolvedLabel } from "./labelCollisions";

export type LabelKind = "region" | "datacenter" | "alert";
export type LabelTone = "info" | "warn" | "danger";

/** One horizontal bar row under a label's text (#179). */
export interface LabelBar {
  /** Stable row identity (the metric id). */
  id: string;
  /** Tiny tag at the start of the row (`P$`, `Tx`, …): colour is never the only signal. */
  short: string;
  /** 0…1 of the full bar width. */
  length: number;
  /** CSS colour of the bar. */
  color: string;
  /** Tooltip / accessible text of the row ("Tax rate: 21%"). */
  title: string;
  /** Draw the row stronger than the others (the active data overlay). */
  emphasis?: boolean;
}

/** Size of the bar block, in CSS px. Mirrors `.bars` in `Labels.module.css`: change them together. */
export const BARS_BLOCK_WIDTH = 88;
const BARS_ROW_PITCH = 8;
const BARS_BLOCK_PADDING = 3;
export function barsBlockHeight(rows: number): number {
  return rows > 0 ? rows * BARS_ROW_PITCH + BARS_BLOCK_PADDING : 0;
}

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
  /**
   * Level of detail by zoom: while the ground scale (CSS px per metre on an orthographic camera) is below this, the label shows its
   * `compactText` even when nothing collides, so zoomed-out views do not flip between long and short names as neighbours move.
   * Needs `avoidOverlap` and `compactText`.
   */
  compactBelowScale?: number;
  /**
   * Bar rows drawn under the text. Updated in place; when space is tight the layer drops them (before it hides the
   * label) — see `resolveLabelOverlaps`. Needs `avoidOverlap` to be collision aware.
   */
  bars?: readonly LabelBar[];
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

/** CSS px per metre on the ground of an orthographic camera (1 unit on screen = 1 m at any zoom); `Infinity` for a perspective camera. */
export function groundScale(camera: Camera, viewportHeight: number): number {
  const ortho = camera as Partial<OrthographicCamera>;
  if (!ortho.isOrthographicCamera || ortho.top === undefined || ortho.bottom === undefined) return Number.POSITIVE_INFINITY;
  const zoom = ortho.zoom ?? 1;
  return (viewportHeight * zoom) / (ortho.top - ortho.bottom);
}

/** Projects `specs` to `out` (resized as needed) and applies the clip rules. Pure math: no DOM. */
export function projectLabels(
  specs: readonly (Pick<LabelSpec, "x" | "y" | "z"> & { bars?: readonly unknown[] })[],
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
    const boxHeight = LABEL_HEIGHT + barsBlockHeight(spec.bars?.length ?? 0);
    let visible = scratch.z > -1 && scratch.z < 1 && x >= margin && x <= width - margin && y >= margin && y <= height - margin;
    if (visible) {
      for (let k = 0; k < occluders.length; k++) {
        const r = occluders[k]!;
        // The label box sits above its anchor (≈ LABEL_WIDTH × LABEL_HEIGHT): hide it if that box touches the occluder.
        if (x + LABEL_HALF_WIDTH >= r.left && x - LABEL_HALF_WIDTH <= r.right && y >= r.top && y - boxHeight <= r.bottom) {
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

/** Identity of a bar set for change detection. */
function barsKey(bars: readonly LabelBar[] | undefined): string {
  if (!bars || bars.length === 0) return "";
  let key = "";
  for (const bar of bars) key += `${bar.id}:${bar.short}:${Math.round(bar.length * 100)}:${bar.color}:${bar.emphasis ? 1 : 0}:${bar.title};`;
  return key;
}

interface BarRow {
  row: HTMLElement;
  glyph: HTMLElement;
  fill: HTMLElement;
  short: string;
  width: number;
  color: string;
  title: string;
  emphasis: boolean;
  shown: boolean;
}

interface PooledLabel {
  el: HTMLElement;
  /** The text node holder (the element itself would also hold the bar block). */
  textEl: HTMLElement;
  /** Bar block, built lazily the first time the label gets bars, then reused. */
  barsEl: HTMLElement | null;
  rows: BarRow[];
  /** Signature of the bars last written, so an unchanged set costs nothing. */
  barsKey: string;
  /** The bar block is currently displayed (it is dropped when space is tight). */
  barsShown: boolean;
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
      const textEl = doc.createElement("span");
      el.appendChild(textEl);
      container.appendChild(el);
      this.pool.push({ el, textEl, barsEl: null, rows: [], barsKey: "", barsShown: false, id: null, text: "", className: "", shown: false, px: NaN, py: NaN, shownText: "" });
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
    const key = chosen.map((s) => `${s.id}|${s.kind}|${s.text}|${s.tone ?? ""}|${s.compactText ?? ""}|${s.compactBelowScale ?? ""}|${s.avoidOverlap ? 1 : 0}|${barsKey(s.bars)}|${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)}`).join("\n");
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
        label.textEl.textContent = spec.text;
        label.text = spec.text;
        label.shownText = spec.text;
        this.domWrites++;
      }
      this.writeBars(label, spec.bars);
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
    const cameraKey = `${width}x${height}|${camera.matrixWorld.elements.join(",")}|${(camera as { zoom?: number }).zoom ?? 1}|${(camera as { top?: number }).top ?? ""}`;
    if (cameraKey === this.lastCameraKey) return;
    this.lastCameraKey = cameraKey;
    projectLabels(this.active, camera, width, height, this.occluders, this.placements);
    const collisions = this.resolveCollisions(camera, width, height);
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
          label.textEl.textContent = wanted;
          label.shownText = wanted;
          this.domWrites++;
        }
      }
      if (!placement.visible) {
        if (label.shown) this.hide(label);
        continue;
      }
      this.showBars(label, resolved ? resolved.bars : true);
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
  private resolveCollisions(camera: Camera, width: number, height: number): Map<number, ResolvedLabel> {
    const out = new Map<number, ResolvedLabel>();
    const boxes: LabelBox[] = [];
    const indices: number[] = [];
    const scale = groundScale(camera, height);
    this.active.forEach((spec, i) => {
      const placement = this.placements[i]!;
      if (!spec.avoidOverlap) return;
      if (!placement.visible) {
        // Hidden by the clip rules: restore the full text for when it comes back.
        out.set(i, { id: spec.id, visible: false, x: placement.x, y: placement.y, compact: false, bars: true, boxWidth: 0, boxHeight: 0 });
        return;
      }
      boxes.push({
        id: spec.id,
        x: placement.x,
        y: placement.y,
        width: estimateLabelWidth(spec.text),
        height: LABEL_BOX_HEIGHT,
        compactWidth: spec.compactText !== undefined ? estimateLabelWidth(spec.compactText) : undefined,
        compactOnly: spec.compactBelowScale !== undefined && scale < spec.compactBelowScale,
        bars: spec.bars && spec.bars.length > 0 ? { width: BARS_BLOCK_WIDTH, height: barsBlockHeight(spec.bars.length) } : undefined,
        priority: spec.priority,
      });
      indices.push(i);
    });
    if (boxes.length > 0) {
      resolveLabelOverlaps(boxes, { width, height }).forEach((resolved, k) => {
        out.set(indices[k]!, resolved);
      });
    }
    return out;
  }

  /** Writes the bar rows of one label in place (rows are built once per pooled element; only changed values are written). */
  private writeBars(label: PooledLabel, bars: readonly LabelBar[] | undefined): void {
    const key = barsKey(bars);
    if (key === label.barsKey) return;
    label.barsKey = key;
    const list = bars ?? [];
    if (list.length === 0) {
      if (label.barsShown) this.showBars(label, false);
      for (const row of label.rows) if (row.shown) this.setRowShown(row, false);
      if (label.el.title) label.el.removeAttribute("title");
      return;
    }
    const doc = label.el.ownerDocument;
    if (!label.barsEl) {
      label.barsEl = doc.createElement("div");
      label.barsEl.dataset.part = "bars";
      label.barsEl.style.display = "none";
      label.el.appendChild(label.barsEl);
      this.domWrites++;
    }
    while (label.rows.length < list.length) {
      const row = doc.createElement("div");
      row.dataset.part = "bar";
      const glyph = doc.createElement("span");
      glyph.dataset.part = "glyph";
      const track = doc.createElement("span");
      track.dataset.part = "track";
      const fill = doc.createElement("i");
      track.appendChild(fill);
      row.append(glyph, track);
      label.barsEl.appendChild(row);
      label.rows.push({ row, glyph, fill, short: "", width: -1, color: "", title: "", emphasis: false, shown: true });
      this.domWrites++;
    }
    list.forEach((bar, k) => {
      const row = label.rows[k]!;
      if (!row.shown) this.setRowShown(row, true);
      if (row.short !== bar.short) {
        row.glyph.dataset.g = bar.short;
        row.short = bar.short;
        this.domWrites++;
      }
      const width = Math.round(Math.min(1, Math.max(0, bar.length)) * 100);
      if (row.width !== width) {
        row.fill.style.width = `${width}%`;
        row.width = width;
        this.domWrites++;
      }
      if (row.color !== bar.color) {
        row.fill.style.background = bar.color;
        row.color = bar.color;
        this.domWrites++;
      }
      if (row.title !== bar.title) {
        row.row.title = bar.title;
        row.title = bar.title;
        this.domWrites++;
      }
      const emphasis = bar.emphasis === true;
      if (row.emphasis !== emphasis) {
        if (emphasis) row.row.dataset.active = "1";
        else delete row.row.dataset.active;
        row.emphasis = emphasis;
        this.domWrites++;
      }
    });
    for (let k = list.length; k < label.rows.length; k++) if (label.rows[k]!.shown) this.setRowShown(label.rows[k]!, false);
    label.el.title = list.map((bar) => bar.title).join("\n");
    this.domWrites++;
  }

  private setRowShown(row: BarRow, shown: boolean): void {
    row.row.style.display = shown ? "" : "none";
    row.shown = shown;
    this.domWrites++;
  }

  /** Shows or hides the bar block of a label (the collision ladder drops it before hiding the label). */
  private showBars(label: PooledLabel, wanted: boolean): void {
    const show = wanted && label.rows.some((row) => row.shown);
    if (show === label.barsShown) return;
    label.barsShown = show;
    if (label.barsEl) label.barsEl.style.display = show ? "" : "none";
    if (show) label.el.dataset.bars = "1";
    else delete label.el.dataset.bars;
    this.domWrites++;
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
