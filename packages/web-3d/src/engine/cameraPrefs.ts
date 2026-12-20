/**
 * Camera preferences persisted in localStorage under a dedicated key, separate from game saves (#94):
 * the projection (perspective / orthographic) plus the last yaw index and zoom per scene.
 *
 * Everything read from storage is untrusted: corrupt JSON, wrong shapes, NaN or out-of-range values fall back to
 * defaults field by field, and storage failures (private mode, quota) never throw.
 */
import { SCENE_IDS, type Projection, type SceneId } from "./types.js";
import type { SceneView } from "./cameraRig.js";

export const CAMERA_PREFS_KEY = "dctycoon.web3d.camera.v1";
/**
 * Version 2 (north-up world map): the world scene no longer has a yaw and its zoom is relative to a new, viewport-fitted
 * default. Version 1 files are still read (projection and the district / hall views are kept) but their world view
 * (a diagonal yaw and a zoom against the old default) is dropped, so returning players also get the north-up map.
 */
export const CAMERA_PREFS_VERSION = 2;
const LEGACY_VERSION = 1;

/** Bounds applied to a persisted zoom before the per-scene bounds clamp it again. */
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 50;

export interface CameraPrefs {
  projection: Projection;
  scenes: Partial<Record<SceneId, SceneView>>;
}

export function defaultCameraPrefs(): CameraPrefs {
  return { projection: "perspective", scenes: {} };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseView(value: unknown): SceneView | null {
  if (!isRecord(value)) return null;
  const { yawIndex, zoom } = value;
  if (typeof yawIndex !== "number" || !Number.isInteger(yawIndex) || yawIndex < 0 || yawIndex > 3) return null;
  if (typeof zoom !== "number" || !Number.isFinite(zoom) || zoom < ZOOM_MIN || zoom > ZOOM_MAX) return null;
  return { yawIndex, zoom };
}

/** Parses the raw stored string. Never throws; invalid parts are dropped individually. */
export function parseCameraPrefs(raw: string | null | undefined): CameraPrefs {
  const prefs = defaultCameraPrefs();
  if (!raw) return prefs;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return prefs;
  }
  if (!isRecord(data) || (data.version !== CAMERA_PREFS_VERSION && data.version !== LEGACY_VERSION)) return prefs;
  if (data.projection === "orthographic" || data.projection === "perspective") prefs.projection = data.projection;
  if (isRecord(data.scenes)) {
    for (const id of SCENE_IDS) {
      if (id === "world" && data.version === LEGACY_VERSION) continue; // diagonal-era world view: migrate to north-up
      const view = parseView(data.scenes[id]);
      if (!view) continue;
      // The world map is always north-up: whatever yaw is stored is ignored.
      prefs.scenes[id] = id === "world" ? { ...view, yawIndex: 0 } : view;
    }
  }
  return prefs;
}

export function serializeCameraPrefs(prefs: CameraPrefs): string {
  return JSON.stringify({ version: CAMERA_PREFS_VERSION, projection: prefs.projection, scenes: prefs.scenes });
}

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // access itself can throw (blocked storage)
  }
}

export function loadCameraPrefs(storage: StorageLike | null = defaultStorage()): CameraPrefs {
  if (!storage) return defaultCameraPrefs();
  try {
    return parseCameraPrefs(storage.getItem(CAMERA_PREFS_KEY));
  } catch {
    return defaultCameraPrefs();
  }
}

export function saveCameraPrefs(prefs: CameraPrefs, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CAMERA_PREFS_KEY, serializeCameraPrefs(prefs));
    return true;
  } catch {
    return false;
  }
}

export function clearCameraPrefs(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(CAMERA_PREFS_KEY);
  } catch {
    // ignore
  }
}

/**
 * In-memory prefs with write-behind persistence: `update*` mutates and schedules a save so a burst of camera
 * movement is one write. `flush()` writes immediately (call on scene change, page hide and dispose).
 */
export class CameraPrefsStore {
  private prefs: CameraPrefs;
  private timer: unknown = null;
  private pending = false;

  constructor(
    private readonly storage: StorageLike | null = defaultStorage(),
    private readonly delayMs = 400,
    private readonly setTimer: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
    private readonly clearTimer: (handle: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  ) {
    this.prefs = loadCameraPrefs(storage);
  }

  get snapshot(): CameraPrefs {
    return this.prefs;
  }

  get projection(): Projection {
    return this.prefs.projection;
  }

  viewFor(scene: SceneId): SceneView | undefined {
    return this.prefs.scenes[scene];
  }

  setProjection(projection: Projection): void {
    if (this.prefs.projection === projection) return;
    this.prefs = { ...this.prefs, projection };
    this.schedule();
  }

  setView(scene: SceneId, view: SceneView): void {
    const existing = this.prefs.scenes[scene];
    if (existing && existing.yawIndex === view.yawIndex && existing.zoom === view.zoom) return;
    this.prefs = { ...this.prefs, scenes: { ...this.prefs.scenes, [scene]: { ...view } } };
    this.schedule();
  }

  /** Forgets everything (stored key removed) and returns to defaults. */
  reset(): void {
    this.cancel();
    this.prefs = defaultCameraPrefs();
    clearCameraPrefs(this.storage);
  }

  flush(): void {
    this.cancel();
    if (!this.pending) return;
    this.pending = false;
    saveCameraPrefs(this.prefs, this.storage);
  }

  dispose(): void {
    this.flush();
  }

  private schedule(): void {
    this.pending = true;
    if (this.timer !== null) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.flush();
    }, this.delayMs);
  }

  private cancel(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }
}
