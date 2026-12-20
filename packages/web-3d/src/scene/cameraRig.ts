/**
 * Minimal near-isometric camera pose for the #87 spike.
 *
 * This is deliberately tiny and replaceable: the full rig (damped 90° snaps, bounds, touch/desktop input,
 * orthographic option) lands in #91–#93 and will supersede this module.
 */

export const ISO_FOV_DEG = 30;
export const ISO_PITCH_DEG = 45;
/** Yaw 45° looks along a diagonal, the classic isometric view of a square grid. */
export const ISO_DEFAULT_YAW_DEG = 45;

export interface IsoCameraParams {
  /** World-space point the camera looks at (y is up). */
  target: readonly [number, number, number];
  yawDeg: number;
  pitchDeg: number;
  /** Distance from the target along the view direction. */
  distance: number;
}

export interface IsoCameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export function computeIsoCameraPose(params: IsoCameraParams): IsoCameraPose {
  const yaw = (params.yawDeg * Math.PI) / 180;
  const pitch = (params.pitchDeg * Math.PI) / 180;
  const horizontal = Math.cos(pitch) * params.distance;
  const [tx, ty, tz] = params.target;
  return {
    position: [
      tx + Math.sin(yaw) * horizontal,
      ty + Math.sin(pitch) * params.distance,
      tz + Math.cos(yaw) * horizontal,
    ],
    target: [tx, ty, tz],
  };
}

/** Distance at which a vertical extent of `height` world units fills the viewport at the given FOV. */
export function distanceToFit(height: number, fovDeg = ISO_FOV_DEG): number {
  return height / 2 / Math.tan((fovDeg * Math.PI) / 360);
}
