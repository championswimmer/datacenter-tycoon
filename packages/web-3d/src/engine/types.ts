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
  /**
   * Yaw (degrees) of yaw index 0 for this scene. Default 45 (the classic isometric diagonal); 0 is "north-up": the
   * camera sits south of the target looking north (−z), so north is at the top of the screen and west on the left.
   */
  baseYawDeg?: number;
  /** The scene is always shown at its base yaw: Q/E, touch twist and persisted yaw are ignored (the world map). */
  yawLocked?: boolean;
  /**
   * Viewport-aware framing for wide scenes (the world map). When set, `defaultDistance`/`maxDistance` are derived from
   * the viewport aspect so that the centre line of the screen spans `defaultHalfWidth` (zoom 1) / `maxHalfWidth`
   * (furthest zoom-out) world units either side of the target, and the camera target is clamped so that centre-line
   * footprint stays inside the rectangle (the view never wanders off the map).
   */
  /**
   * Portrait screens (aspect < 1): the horizontal field is the tight one, so a scene fitted to the *vertical* field shows
   * only a slice of its width. `halfWidth` is the world half-extent (as seen on screen) that should be reachable: the
   * default distance shows ~70 % of it, the furthest zoom-out all of it plus a margin. Ignored on landscape screens and
   * for scenes that use `framing`.
   */
  portraitFit?: { halfWidth: number };
  framing?: {
    defaultHalfWidth: number;
    /** Default half-width for landscape screens (aspect ≥ 1.4; blended in from aspect 1), e.g. to keep a left HUD column clear. */
    wideDefaultHalfWidth?: number;
    maxHalfWidth: number;
  };
}

/** Which scene is showing and what it is about (#96). Mirrors the hash routes `#/world`, `#/region/<id>`, `#/dc/<id>`. */
export type SceneRoute =
  | { scene: "world" }
  | { scene: "district"; regionId: string }
  | { scene: "hall"; datacenterId: string };

export function sceneRouteKey(route: SceneRoute): string {
  switch (route.scene) {
    case "world":
      return "world";
    case "district":
      return `district:${route.regionId}`;
    case "hall":
      return `hall:${route.datacenterId}`;
  }
}
