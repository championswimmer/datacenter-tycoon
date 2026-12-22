/**
 * Phone-sized lot tap targets (the region view).
 *
 * The whole lot grid is ~1.1 km wide, so on a phone (390 px) a lot (128 × 80 m) is only ~50 × 35 px. A finger needs ≥ 44 px, so two things
 * keep a lot tappable:
 *  - **Framing** (`tapFriendlyFit`): when the whole grid would show lots smaller than {@link MIN_LOT_TAP_PX}, the district opens zoomed in until
 *    a lot's screen box is that big (the player zooms out to the whole grid, pans, or uses the selection list).
 *  - **Forgiveness** (`pickDistrictOnScreen`): while lots are smaller than {@link FORGIVE_BELOW_PX} on screen (phones, small tablets), a tap that misses every exact hit box
 *    (the meadow around a campus, a road, the rim of a lot) still selects the lot under it, or the nearest lot whose screen box, grown to at
 *    least {@link MIN_LOT_TAP_PX} on each axis, holds the tap. Once lots are big enough nothing changes: picking stays exact (mouse included).
 * Pure maths on pixels and ground rectangles; the camera-dependent part only projects four corners per lot.
 */
import { Vector3, type Camera } from "three";
import { CAMERA_PITCH_DEG } from "../../engine/cameraMath";
import type { ViewFit } from "../../engine/types";
import type { WorldRect } from "./districtGenerator";
import type { DistrictLayout, DistrictPick } from "./districtLayout";

/** The smallest comfortable touch target (CSS px), the WCAG / Apple HIG size. */
export const MIN_LOT_TAP_PX = 44;

/**
 * Forgiveness stays on while a lot's screen box is under this (1.5 × the minimum): the phone framing sits right at {@link MIN_LOT_TAP_PX}, where
 * the meadow around a campus must still select it. A laptop (a lot ~90 px) keeps exact picking.
 */
export const FORGIVE_BELOW_PX = MIN_LOT_TAP_PX * 1.5;

export interface PixelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const boxWidth = (b: PixelBox): number => b.right - b.left;
const boxHeight = (b: PixelBox): number => b.bottom - b.top;

/**
 * Screen size (px per metre = 1) of a ground rectangle at a diagonal yaw and the fixed pitch: the screen box of a
 * `width × depth` lot is `(width + depth) / √2` wide and that times `sin(pitch)` tall.
 */
export function lotScreenSizePerMetre(rect: WorldRect): { width: number; height: number } {
  const diagonal = (rect.maxX - rect.minX + (rect.maxZ - rect.minZ)) / Math.SQRT2;
  return { width: diagonal, height: diagonal * Math.sin((CAMERA_PITCH_DEG * Math.PI) / 180) };
}

export interface FocusInput {
  /** Canvas size in CSS px. */
  viewport: { width: number; height: number };
  /** What the whole-grid framing shows (`districtGridFit`). */
  gridFit: ViewFit;
  /** A lot of the grid (they are all the same size). */
  lot: WorldRect;
  minPx?: number;
}

/**
 * The framing that makes a lot's screen box at least `minPx` on both axes, or `null` when the whole-grid framing already does (a
 * desktop). The returned fit has the viewport's aspect, so it frames exactly the zoom that gives that scale.
 */
export function tapFriendlyFit(input: FocusInput): ViewFit | null {
  const { viewport, gridFit, lot } = input;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const minPx = input.minPx ?? MIN_LOT_TAP_PX;
  const aspect = viewport.width / viewport.height;
  // px per metre of the whole-grid framing (the viewport's vertical field is the larger of the two fits).
  const gridScale = viewport.height / (2 * Math.max(gridFit.halfHeight, gridFit.halfWidth / aspect));
  const size = lotScreenSizePerMetre(lot);
  const required = minPx / Math.min(size.width, size.height);
  if (gridScale >= required) return null;
  return { halfWidth: viewport.width / (2 * required), halfHeight: viewport.height / (2 * required) };
}

export interface ScreenLotTarget {
  /** What a tap on the lot selects. */
  pick: DistrictPick;
  rect: WorldRect;
}

const cache = new WeakMap<DistrictLayout, readonly ScreenLotTarget[]>();

/** Every lot of the district as a tap target (campuses, free buildable lots, infrastructure), cached per layout. */
export function lotTargets(layout: DistrictLayout): readonly ScreenLotTarget[] {
  let targets = cache.get(layout);
  if (!targets) {
    targets = [
      ...layout.lots.map((lot): ScreenLotTarget => ({ rect: lot.rect, pick: { kind: "datacenter", datacenterId: lot.datacenterId, distance: 0 } })),
      ...layout.freeLots.map((lot): ScreenLotTarget => ({ rect: lot.rect, pick: { kind: "freeLot", lotId: lot.lotId, distance: 0 } })),
      ...layout.infrastructure.map((site): ScreenLotTarget => ({ rect: site.rect, pick: { kind: "infrastructure", lotId: site.lotId, infrastructureKind: site.kind, distance: 0 } })),
    ];
    cache.set(layout, targets);
  }
  return targets;
}

/**
 * The target a tap at pixel `tap` (ground point `ground` under it, when known) selects among screen boxes `boxes` (parallel to `targets`).
 * Pure: the camera projection is done by the caller. `null` when lots are big enough (`forgiveBelowPx`) that exact picking suffices, or nothing is close.
 */
export function chooseLotOnScreen(
  tap: { x: number; y: number },
  ground: { x: number; z: number } | null,
  targets: readonly ScreenLotTarget[],
  boxes: readonly PixelBox[],
  minPx: number = MIN_LOT_TAP_PX,
  forgiveBelowPx: number = FORGIVE_BELOW_PX,
): DistrictPick | null {
  const first = boxes[0];
  if (!first || Math.min(boxWidth(first), boxHeight(first)) >= forgiveBelowPx) return null;
  if (ground) {
    const inside = targets.find(({ rect }) => ground.x >= rect.minX && ground.x <= rect.maxX && ground.z >= rect.minZ && ground.z <= rect.maxZ);
    if (inside) return inside.pick;
  }
  let best: { pick: DistrictPick; d: number } | null = null;
  boxes.forEach((box, i) => {
    const cx = (box.left + box.right) / 2;
    const cy = (box.top + box.bottom) / 2;
    const halfW = Math.max(boxWidth(box), minPx) / 2;
    const halfH = Math.max(boxHeight(box), minPx) / 2;
    if (Math.abs(tap.x - cx) > halfW || Math.abs(tap.y - cy) > halfH) return;
    const d = Math.hypot(tap.x - cx, tap.y - cy);
    if (!best || d < best.d) best = { pick: targets[i]!.pick, d };
  });
  return (best as { pick: DistrictPick } | null)?.pick ?? null;
}

const _corner = new Vector3();

/** Screen box (CSS px) of a ground rectangle. */
export function projectRect(rect: WorldRect, camera: Camera, width: number, height: number): PixelBox {
  const box: PixelBox = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const [x, z] of [[rect.minX, rect.minZ], [rect.maxX, rect.minZ], [rect.maxX, rect.maxZ], [rect.minX, rect.maxZ]] as const) {
    _corner.set(x, 0, z).project(camera);
    const px = (_corner.x * 0.5 + 0.5) * width;
    const py = (-_corner.y * 0.5 + 0.5) * height;
    box.left = Math.min(box.left, px);
    box.right = Math.max(box.right, px);
    box.top = Math.min(box.top, py);
    box.bottom = Math.max(box.bottom, py);
  }
  return box;
}

/** The forgiving screen-space pick: what the exact pick missed, resolved from the tap's pixel and ground point. */
export function pickDistrictOnScreen(
  layout: DistrictLayout,
  camera: Camera,
  viewport: { width: number; height: number },
  ndc: { x: number; y: number },
  ground: { x: number; z: number } | null,
): DistrictPick | null {
  const targets = lotTargets(layout);
  if (targets.length === 0 || !(viewport.width > 0) || !(viewport.height > 0)) return null;
  camera.updateMatrixWorld();
  // Lots are one size: when the first is big enough on screen, no lot needs help (skip projecting the rest).
  const first = projectRect(targets[0]!.rect, camera, viewport.width, viewport.height);
  if (Math.min(boxWidth(first), boxHeight(first)) >= FORGIVE_BELOW_PX) return null;
  const boxes = targets.map((t, i) => (i === 0 ? first : projectRect(t.rect, camera, viewport.width, viewport.height)));
  return chooseLotOnScreen({ x: (ndc.x * 0.5 + 0.5) * viewport.width, y: (-ndc.y * 0.5 + 0.5) * viewport.height }, ground, targets, boxes);
}
