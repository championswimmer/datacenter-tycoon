import { describe, expect, it, vi } from "vitest";
import {
  LOOK_SETTINGS_KEY,
  LookSettingsStore,
  defaultLookSettings,
  defaultRegionBars,
  effectiveTier,
  parseLookSettings,
  qualityOverrideFromSearch,
} from "./lookSettings";

const desktop = { coarsePointer: false } as const;
const phone = { coarsePointer: true } as const;
const narrowPhone = { coarsePointer: true, narrowViewport: true } as const;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    data,
  };
}

describe("look settings defaults and parsing", () => {
  it("defaults to auto quality, day/night on, and phones start on low", () => {
    expect(defaultLookSettings(desktop)).toEqual({ quality: "auto", autoTier: "high", dayNight: true, regionBars: true });
    expect(defaultLookSettings(phone)).toEqual({ quality: "auto", autoTier: "low", dayNight: true, regionBars: true });
  });

  it("falls back to defaults for missing, malformed or unknown values", () => {
    expect(parseLookSettings(null, desktop)).toEqual(defaultLookSettings(desktop));
    expect(parseLookSettings("{not json", desktop)).toEqual(defaultLookSettings(desktop));
    expect(parseLookSettings(JSON.stringify({ quality: "ultra", autoTier: 3, dayNight: "yes" }), desktop)).toEqual(
      defaultLookSettings(desktop),
    );
  });

  it("never restores a high auto tier on a touch device", () => {
    const parsed = parseLookSettings(JSON.stringify({ quality: "auto", autoTier: "high", dayNight: false }), phone);
    expect(parsed.autoTier).toBe("medium");
    expect(parsed.dayNight).toBe(false);
  });

  it("region bars default: on for desktops and tablets, off on a phone-sized touch screen", () => {
    expect(defaultRegionBars(desktop)).toBe(true);
    expect(defaultRegionBars(phone)).toBe(true); // a tablet: coarse pointer, wide screen
    expect(defaultRegionBars({ coarsePointer: false, narrowViewport: true })).toBe(true); // a narrow desktop window
    expect(defaultRegionBars(narrowPhone)).toBe(false);
  });

  it("keeps the region metric bars switch (#180): stored value wins, junk falls back, the store persists and notifies", () => {
    expect(parseLookSettings(JSON.stringify({ regionBars: false }), desktop).regionBars).toBe(false);
    expect(parseLookSettings(JSON.stringify({ regionBars: "no" }), narrowPhone).regionBars).toBe(false);
    expect(parseLookSettings(JSON.stringify({ regionBars: true }), narrowPhone).regionBars).toBe(true);
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const store = new LookSettingsStore(storage, phone);
    expect(store.get().regionBars).toBe(true);
    const seen: boolean[] = [];
    store.subscribe((value) => seen.push(value.regionBars));
    store.set({ regionBars: false });
    expect(seen).toEqual([false]);
    expect(JSON.parse(data.get(LOOK_SETTINGS_KEY) as string)).toMatchObject({ regionBars: false });
    expect(new LookSettingsStore(storage, phone).get().regionBars).toBe(false);
  });

  it("resolves the effective tier from the preference", () => {
    expect(effectiveTier({ quality: "auto", autoTier: "medium", dayNight: true, regionBars: true })).toBe("medium");
    expect(effectiveTier({ quality: "low", autoTier: "medium", dayNight: true, regionBars: true })).toBe("low");
  });

  it("reads ?quality= overrides", () => {
    expect(qualityOverrideFromSearch("?debug=1&quality=high")).toBe("high");
    expect(qualityOverrideFromSearch("?quality=auto")).toBe("auto");
    expect(qualityOverrideFromSearch("?quality=bogus")).toBeUndefined();
    expect(qualityOverrideFromSearch("")).toBeUndefined();
  });
});

describe("LookSettingsStore", () => {
  it("persists changes under its own key and restores them", () => {
    const storage = memoryStorage();
    const store = new LookSettingsStore(storage, desktop);
    store.set({ quality: "medium", dayNight: false });
    expect(JSON.parse(storage.data.get(LOOK_SETTINGS_KEY) as string)).toMatchObject({ quality: "medium", dayNight: false });
    expect(new LookSettingsStore(storage, desktop).get()).toMatchObject({ quality: "medium", dayNight: false });
  });

  it("notifies subscribers once per real change and not for no-ops", () => {
    const store = new LookSettingsStore(memoryStorage(), desktop);
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.set({ dayNight: false });
    store.set({ dayNight: false });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.set({ dayNight: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("applies a transient quality override without persisting it, and choosing a quality clears it", () => {
    const storage = memoryStorage();
    const store = new LookSettingsStore(storage, desktop);
    store.setTransientQuality("low");
    expect(store.get().quality).toBe("low");
    expect(storage.setItem).not.toHaveBeenCalled();
    store.set({ quality: "medium" });
    expect(store.get().quality).toBe("medium");
  });

  it("survives a throwing storage (private mode)", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    const store = new LookSettingsStore(broken, desktop);
    expect(() => store.set({ quality: "low" })).not.toThrow();
    expect(store.get().quality).toBe("low");
  });

  it("exposes the auto ceiling for the device", () => {
    expect(new LookSettingsStore(undefined, phone).autoCeiling).toBe("medium");
    expect(new LookSettingsStore(undefined, desktop).autoCeiling).toBe("high");
  });
});
