/** Shared engine types. Kept dependency-free so every engine module can import them without cycles. */

/** The three scene scales (#89): world map → city district → datacenter hall. */
export type SceneId = "world" | "district" | "hall";
export const SCENE_IDS: readonly SceneId[] = ["world", "district", "hall"];

export type Projection = "perspective" | "orthographic";

/**
 * Per-scene camera limits (#91), in world units on the ground plane (x/z; y is up).
 * The camera target is clamped into the rectangle; the camera distance into `[minDistance, maxDistance]`.
 */
export interface SceneBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minDistance: number;
  maxDistance: number;
  /** Distance used at zoom 1 and when a scene opens for the first time. */
  defaultDistance: number;
}
