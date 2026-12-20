import { describe, expect, it, vi } from "vitest";
import {
  CAMERA_PREFS_KEY,
  CameraPrefsStore,
  clearCameraPrefs,
  defaultCameraPrefs,
  loadCameraPrefs,
  parseCameraPrefs,
  saveCameraPrefs,
  serializeCameraPrefs,
} from "./cameraPrefs.js";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

describe("camera prefs parsing", () => {
  it("uses a dedicated versioned key", () => {
    expect(CAMERA_PREFS_KEY).toBe("dctycoon.web3d.camera.v1");
  });

  it("round-trips valid prefs", () => {
    const prefs = {
      projection: "orthographic" as const,
      scenes: { world: { yawIndex: 2, zoom: 1.5 }, hall: { yawIndex: 0, zoom: 0.75 } },
    };
    // The world map is always north-up: a stored world yaw is ignored on read.
    expect(parseCameraPrefs(serializeCameraPrefs(prefs))).toEqual({
      ...prefs,
      scenes: { world: { yawIndex: 0, zoom: 1.5 }, hall: { yawIndex: 0, zoom: 0.75 } },
    });
    const district = { projection: "perspective" as const, scenes: { district: { yawIndex: 3, zoom: 0.8 } } };
    expect(parseCameraPrefs(serializeCameraPrefs(district))).toEqual(district);
  });

  it("migrates diagonal-era (version 1) prefs: the old world view is dropped, everything else kept", () => {
    const legacy = JSON.stringify({
      version: 1,
      projection: "orthographic",
      scenes: { world: { yawIndex: 1, zoom: 1.5 }, district: { yawIndex: 2, zoom: 1.1 }, hall: { yawIndex: 3, zoom: 2 } },
    });
    expect(parseCameraPrefs(legacy)).toEqual({
      projection: "orthographic",
      scenes: { district: { yawIndex: 2, zoom: 1.1 }, hall: { yawIndex: 3, zoom: 2 } },
    });
    expect(parseCameraPrefs(legacy).scenes.world).toBeUndefined();
  });

  it("never reads a non-zero world yaw, even from current-version data", () => {
    const raw = JSON.stringify({ version: 2, projection: "perspective", scenes: { world: { yawIndex: 3, zoom: 1.2 } } });
    expect(parseCameraPrefs(raw).scenes.world).toEqual({ yawIndex: 0, zoom: 1.2 });
  });

  it.each([
    ["null", null],
    ["empty", ""],
    ["not json", "{oops"],
    ["array", "[]"],
    ["string", '"x"'],
    ["wrong version", '{"version":3,"projection":"orthographic"}'],
  ])("falls back to defaults on %s", (_name, raw) => {
    expect(parseCameraPrefs(raw)).toEqual(defaultCameraPrefs());
  });

  it("drops invalid fields individually and keeps the valid ones", () => {
    const raw = JSON.stringify({
      version: 1,
      projection: "fisheye",
      scenes: {
        world: { yawIndex: 7, zoom: 1 },
        district: { yawIndex: 1, zoom: "big" },
        hall: { yawIndex: 3, zoom: 2 },
        unknown: { yawIndex: 0, zoom: 1 },
      },
    });
    expect(parseCameraPrefs(raw)).toEqual({ projection: "perspective", scenes: { hall: { yawIndex: 3, zoom: 2 } } });
  });

  it("rejects NaN, infinite, zero and absurd zoom and fractional yaw", () => {
    const raw = `{"version":1,"scenes":{"world":{"yawIndex":0.5,"zoom":1},"district":{"yawIndex":0,"zoom":0},"hall":{"yawIndex":0,"zoom":1e9}}}`;
    expect(parseCameraPrefs(raw).scenes).toEqual({});
  });
});

describe("camera prefs storage", () => {
  it("loads, saves and clears through storage", () => {
    const storage = memoryStorage();
    expect(loadCameraPrefs(storage)).toEqual(defaultCameraPrefs());
    expect(saveCameraPrefs({ projection: "orthographic", scenes: {} }, storage)).toBe(true);
    expect(loadCameraPrefs(storage).projection).toBe("orthographic");
    clearCameraPrefs(storage);
    expect(storage.data.has(CAMERA_PREFS_KEY)).toBe(false);
    expect(loadCameraPrefs(storage)).toEqual(defaultCameraPrefs());
  });

  it("never throws when storage is missing or throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadCameraPrefs(broken)).toEqual(defaultCameraPrefs());
    expect(saveCameraPrefs(defaultCameraPrefs(), broken)).toBe(false);
    expect(() => clearCameraPrefs(broken)).not.toThrow();
    expect(loadCameraPrefs(null)).toEqual(defaultCameraPrefs());
    expect(saveCameraPrefs(defaultCameraPrefs(), null)).toBe(false);
  });
});

describe("CameraPrefsStore", () => {
  function setup(initial: Record<string, string> = {}) {
    const storage = memoryStorage(initial);
    const timers: Array<() => void> = [];
    const store = new CameraPrefsStore(storage, 100, (fn) => timers.push(fn) && timers.length - 1, () => undefined);
    return { storage, store, timers };
  }

  it("restores persisted prefs on construction (reload restores the camera)", () => {
    const { store } = setup({
      [CAMERA_PREFS_KEY]: serializeCameraPrefs({ projection: "orthographic", scenes: { district: { yawIndex: 3, zoom: 2 } } }),
    });
    expect(store.projection).toBe("orthographic");
    expect(store.viewFor("district")).toEqual({ yawIndex: 3, zoom: 2 });
    expect(store.viewFor("world")).toBeUndefined();
  });

  it("coalesces bursts of updates into one write and writes on flush", () => {
    const { storage, store, timers } = setup();
    store.setView("district", { yawIndex: 1, zoom: 1 });
    store.setView("district", { yawIndex: 2, zoom: 1.2 });
    store.setProjection("orthographic");
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(timers).toHaveLength(1);
    timers[0]!();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(parseCameraPrefs(storage.data.get(CAMERA_PREFS_KEY))).toEqual({
      projection: "orthographic",
      scenes: { district: { yawIndex: 2, zoom: 1.2 } },
    });
  });

  it("does not write when nothing changed and flush() is a no-op without pending changes", () => {
    const { storage, store } = setup();
    store.setView("hall", { yawIndex: 0, zoom: 1 });
    store.flush();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    store.setView("hall", { yawIndex: 0, zoom: 1 });
    store.setProjection("perspective");
    store.flush();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it("reset clears the key and returns to defaults cleanly", () => {
    const { storage, store } = setup();
    store.setView("world", { yawIndex: 1, zoom: 2 });
    store.flush();
    expect(storage.data.has(CAMERA_PREFS_KEY)).toBe(true);
    store.reset();
    expect(storage.data.has(CAMERA_PREFS_KEY)).toBe(false);
    expect(store.snapshot).toEqual(defaultCameraPrefs());
    store.flush();
    expect(storage.data.has(CAMERA_PREFS_KEY)).toBe(false);
  });
});
