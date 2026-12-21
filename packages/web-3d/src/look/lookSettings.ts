/**
 * Persisted look settings (#153): quality preference (auto or a manual tier), the last tier auto mode settled on, and the
 * day/night switch. Stored under its own key, separate from saves and camera prefs. A small external store with
 * `subscribe` / `getSnapshot` so React (`useSyncExternalStore`) and plain TypeScript (the look controller) share it.
 */
import { useSyncExternalStore } from "react";
import {
  initialTierFor,
  isQualityPreference,
  isQualityTier,
  maxAutoTierFor,
  readDeviceHints,
  type DeviceHints,
  type QualityPreference,
  type QualityTier,
} from "./quality";

export const LOOK_SETTINGS_KEY = "dctycoon.web3d.look.v1";

export interface LookSettings {
  quality: QualityPreference;
  /** The tier auto mode is on (persisted so a reload does not restart from the bottom). */
  autoTier: QualityTier;
  /** Cosmetic day/night cycle (#152). */
  dayNight: boolean;
  /** World map: metric bars under each region's name (#180). */
  regionBars: boolean;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/**
 * Region metric bars default: on for desktops and tablets, off on phones. At 390 px the whole world is ~390 px wide, so
 * eight 60 px tall labels cannot sit apart: with bars on, five of the eight lose their city name (the screenshot QA in plan
 * 056). A phone player turns them on with the "Bars" chip, and they appear on the labels that have room as they zoom in.
 */
export function defaultRegionBars(hints: DeviceHints): boolean {
  return !(hints.coarsePointer && hints.narrowViewport === true);
}

export function defaultLookSettings(hints: DeviceHints = readDeviceHints()): LookSettings {
  return { quality: "auto", autoTier: initialTierFor(hints), dayNight: true, regionBars: defaultRegionBars(hints) };
}

/** Parses stored JSON defensively; unknown or malformed fields fall back to the defaults. */
export function parseLookSettings(raw: string | null | undefined, hints: DeviceHints = readDeviceHints()): LookSettings {
  const defaults = defaultLookSettings(hints);
  if (!raw) return defaults;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof LookSettings, unknown>>;
    const ceiling = maxAutoTierFor(hints);
    let autoTier = isQualityTier(parsed.autoTier) ? parsed.autoTier : defaults.autoTier;
    if (hints.coarsePointer && autoTier === "high") autoTier = ceiling;
    return {
      quality: isQualityPreference(parsed.quality) ? parsed.quality : defaults.quality,
      autoTier,
      dayNight: typeof parsed.dayNight === "boolean" ? parsed.dayNight : defaults.dayNight,
      regionBars: typeof parsed.regionBars === "boolean" ? parsed.regionBars : defaults.regionBars,
    };
  } catch {
    return defaults;
  }
}

export function effectiveTier(settings: LookSettings): QualityTier {
  return settings.quality === "auto" ? settings.autoTier : settings.quality;
}

export type LookSettingsListener = (settings: LookSettings) => void;

export class LookSettingsStore {
  private persisted: LookSettings;
  private override: QualityPreference | undefined;
  private view: LookSettings;
  private readonly listeners = new Set<LookSettingsListener>();

  constructor(
    private readonly storage: StorageLike | undefined,
    private readonly hints: DeviceHints = readDeviceHints(),
    private readonly key: string = LOOK_SETTINGS_KEY,
  ) {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch {
      raw = null;
    }
    this.persisted = parseLookSettings(raw, hints);
    this.view = this.persisted;
  }

  /** Current settings, including a transient `?quality=` override. */
  get(): LookSettings {
    return this.view;
  }

  /** Highest tier auto mode may use on this device. */
  get autoCeiling(): QualityTier {
    return maxAutoTierFor(this.hints);
  }

  /** A quality preference that applies to this page load only (not persisted); choosing a quality in the UI clears it. */
  setTransientQuality(quality: QualityPreference | undefined): void {
    this.override = quality;
    this.refresh();
  }

  set(patch: Partial<LookSettings>): void {
    if (patch.quality !== undefined) this.override = undefined;
    const next = { ...this.persisted, ...patch };
    const changed =
      next.quality !== this.persisted.quality ||
      next.autoTier !== this.persisted.autoTier ||
      next.dayNight !== this.persisted.dayNight ||
      next.regionBars !== this.persisted.regionBars;
    if (changed) {
      this.persisted = next;
      try {
        this.storage?.setItem(this.key, JSON.stringify(next));
      } catch {
        // Private mode / quota: the setting still applies for this session.
      }
    }
    this.refresh();
  }

  subscribe(listener: LookSettingsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private refresh(): void {
    const view = this.override ? { ...this.persisted, quality: this.override } : this.persisted;
    if (view.quality === this.view.quality && view.autoTier === this.view.autoTier && view.dayNight === this.view.dayNight && view.regionBars === this.view.regionBars) return;
    this.view = view;
    for (const listener of [...this.listeners]) listener(view);
  }
}

/** `?quality=low|medium|high|auto` overrides the stored preference for this page load only (QA, screenshots, bug reports). */
export function qualityOverrideFromSearch(search: string): QualityPreference | undefined {
  const value = new URLSearchParams(search).get("quality");
  return isQualityPreference(value) ? value : undefined;
}

let singleton: LookSettingsStore | null = null;

/** The app-wide store (lazy so tests and SSR never touch `localStorage` on import). */
export function getLookSettings(): LookSettingsStore {
  if (!singleton) {
    let storage: StorageLike | undefined;
    try {
      storage = globalThis.localStorage;
    } catch {
      storage = undefined;
    }
    singleton = new LookSettingsStore(storage);
    const override = typeof location === "undefined" ? undefined : qualityOverrideFromSearch(location.search);
    if (override) singleton.setTransientQuality(override);
  }
  return singleton;
}

/** Test hook: replace (or clear) the singleton. */
export function setLookSettingsForTests(store: LookSettingsStore | null): void {
  singleton = store;
}

export function useLookSettings(): LookSettings {
  const store = getLookSettings();
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.get(),
    () => store.get(),
  );
}
