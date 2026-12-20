/**
 * Screen-space hit testing for the world map's regions (fat-finger forgiveness).
 *
 * The exact test is a ray against each region's 3D hit cylinder (see `worldScene.pickRegion`). That is a small target on a
 * phone at the default zoom (a whole continent in 390 px), so a tap that lands a little beside a pin used to select
 * nothing. This pass runs when the ray misses: every region offers
 *  - a **pin target**: a disc of at least {@link MIN_TAP_RADIUS_PX} CSS px around its projected pin, and
 *  - a **label target**: the box of its in-world label (the label layer is `pointer-events: none`, so the tap reaches the
 *    canvas; the box is where the label is drawn), grown by {@link LABEL_PAD_PX}.
 * The nearest target wins. Pure maths on pixels: no three.js, tested without a GPU.
 */
export const MIN_TAP_RADIUS_PX = 28;
/** Label box (bottom-centre anchored, like `labelLayer`): half width and height of the drawn pill. */
export const LABEL_HALF_WIDTH_PX = 60;
export const LABEL_HEIGHT_PX = 24;
export const LABEL_PAD_PX = 6;

export interface PixelPoint {
  x: number;
  y: number;
}

export interface RegionScreenTarget {
  id: string;
  /** The projected pin (plinth top). `null` when it is behind the camera. */
  pin: PixelPoint | null;
  /** The projected label anchor (bottom centre of the label). `null` when there is no label or it is behind the camera. */
  label: PixelPoint | null;
}

/** Distance from a point to an axis-aligned box (0 inside). */
function distanceToBox(p: PixelPoint, left: number, top: number, right: number, bottom: number): number {
  const dx = Math.max(left - p.x, 0, p.x - right);
  const dy = Math.max(top - p.y, 0, p.y - bottom);
  return Math.hypot(dx, dy);
}

/** The id of the region whose pin or label is nearest `tap`, within the tolerances above; `null` when none is close enough. */
export function pickRegionOnScreen(
  tap: PixelPoint,
  targets: readonly RegionScreenTarget[],
  minRadius: number = MIN_TAP_RADIUS_PX,
): string | null {
  let best: { id: string; score: number } | null = null;
  for (const target of targets) {
    let score = Number.POSITIVE_INFINITY;
    if (target.pin) {
      const d = Math.hypot(tap.x - target.pin.x, tap.y - target.pin.y);
      if (d <= minRadius) score = Math.min(score, d);
    }
    if (target.label) {
      const { x, y } = target.label;
      const d = distanceToBox(tap, x - LABEL_HALF_WIDTH_PX, y - LABEL_HEIGHT_PX, x + LABEL_HALF_WIDTH_PX, y);
      // Inside the box counts as a very close hit; within the padding is still a hit.
      if (d <= LABEL_PAD_PX) score = Math.min(score, d);
    }
    if (score < (best?.score ?? Number.POSITIVE_INFINITY)) best = { id: target.id, score };
  }
  return best?.id ?? null;
}
