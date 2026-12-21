/**
 * Screen-space hit testing for the world map's pins (fat-finger forgiveness).
 *
 * The exact test is a ray against each region's 3D hit cylinder (see `worldScene.pickRegion`). That is a small target on a
 * phone at the default zoom (a whole continent in 390 px), so a tap that lands a little beside a pin used to select
 * nothing. This pass runs when the ray misses: every region offers a disc of at least {@link MIN_TAP_RADIUS_PX} CSS px
 * around its projected pin and the nearest one wins. Region *labels* are not handled here: `labels/labelHit.ts`
 * (`pickRegionLabel`, DOM based, run first by the interaction controller) is the single label-tap path.
 * Pure maths on pixels: no three.js, tested without a GPU.
 */
export const MIN_TAP_RADIUS_PX = 28;

export interface PixelPoint {
  x: number;
  y: number;
}

export interface RegionScreenTarget {
  id: string;
  /** The projected pin (plinth top). `null` when it is behind the camera. */
  pin: PixelPoint | null;
}

/** The id of the region whose pin is nearest `tap` within the radius; `null` when none is close enough. */
export function pickRegionOnScreen(
  tap: PixelPoint,
  targets: readonly RegionScreenTarget[],
  minRadius: number = MIN_TAP_RADIUS_PX,
): string | null {
  let best: { id: string; score: number } | null = null;
  for (const target of targets) {
    if (!target.pin) continue;
    const d = Math.hypot(tap.x - target.pin.x, tap.y - target.pin.y);
    if (d <= minRadius && d < (best?.score ?? Number.POSITIVE_INFINITY)) best = { id: target.id, score: d };
  }
  return best?.id ?? null;
}
