/**
 * Quality tiers (#153). One table decides what the look pipeline costs; everything else (lighting rig, composer chain,
 * ambient life, pixel ratio) reads `qualitySettingsFor(tier)`. Pure data + pure functions, tested without a GPU.
 *
 * | tier   | post-processing chain                         | shadow map | DPR cap | ambient life |
 * |--------|-----------------------------------------------|-----------|---------|--------------|
 * | low    | none (renderer tone mapping, hardware MSAA)   | 1024      | 1.25    | off          |
 * | medium | AO (half-res) + bloom (half-res) + LUT + SMAA | 2048      | 1.5     | on           |
 * | high   | AO + tilt-shift + bloom + LUT + SMAA          | 4096      | 2       | on           |
 */
export type QualityTier = "low" | "medium" | "high";
export type QualityPreference = "auto" | QualityTier;

export const QUALITY_TIERS: readonly QualityTier[] = ["low", "medium", "high"];

export interface QualitySettings {
  tier: QualityTier;
  /** Run the pmndrs `EffectComposer` at all. When false the renderer tone-maps and MSAA antialiases directly. */
  postprocessing: boolean;
  /** N8AO ambient occlusion (perspective and orthographic cameras alike). */
  ao: boolean;
  aoHalfRes: boolean;
  aoQuality: "performance" | "low" | "medium" | "high";
  tiltShift: boolean;
  bloom: boolean;
  /** Bloom render-target scale (1 = full resolution). */
  bloomResolutionScale: number;
  smaa: boolean;
  /** Colour-grading LUT (merged with tone mapping: one texture fetch). */
  lut: boolean;
  /** Side of the square sun shadow map. */
  shadowMapSize: number;
  /** Upper bound for the pixel ratio at this tier (further limited by the device cap). */
  dprCap: number;
  /** Traffic, steam and other ambient animation (`districtQuality`). */
  ambientLife: boolean;
}

const TABLE: Readonly<Record<QualityTier, QualitySettings>> = {
  low: {
    tier: "low",
    postprocessing: false,
    ao: false,
    aoHalfRes: true,
    aoQuality: "performance",
    tiltShift: false,
    bloom: false,
    bloomResolutionScale: 0.25,
    smaa: false,
    lut: false,
    shadowMapSize: 1024,
    dprCap: 1.25,
    ambientLife: false,
  },
  medium: {
    tier: "medium",
    postprocessing: true,
    ao: true,
    aoHalfRes: true,
    aoQuality: "low",
    tiltShift: false,
    bloom: true,
    bloomResolutionScale: 0.5,
    smaa: true,
    lut: true,
    shadowMapSize: 2048,
    dprCap: 1.5,
    ambientLife: true,
  },
  high: {
    tier: "high",
    postprocessing: true,
    ao: true,
    aoHalfRes: false,
    aoQuality: "medium",
    tiltShift: true,
    bloom: true,
    bloomResolutionScale: 1,
    smaa: true,
    lut: true,
    shadowMapSize: 4096,
    dprCap: 2,
    ambientLife: true,
  },
};

export function qualitySettingsFor(tier: QualityTier): QualitySettings {
  return TABLE[tier];
}

export function isQualityTier(value: unknown): value is QualityTier {
  return value === "low" || value === "medium" || value === "high";
}

export function isQualityPreference(value: unknown): value is QualityPreference {
  return value === "auto" || isQualityTier(value);
}

export function tierIndex(tier: QualityTier): number {
  return QUALITY_TIERS.indexOf(tier);
}

/** One tier lower/higher, clamped. */
export function stepTier(tier: QualityTier, direction: 1 | -1): QualityTier {
  const next = Math.min(QUALITY_TIERS.length - 1, Math.max(0, tierIndex(tier) + direction));
  return QUALITY_TIERS[next] as QualityTier;
}

export interface DeviceHints {
  /** `(pointer: coarse)` — phones and tablets. */
  coarsePointer: boolean;
  /** `(max-width: 767px)`: the phone layout (the HUD's own breakpoint). Omitted = not known / no. */
  narrowViewport?: boolean;
  /** `navigator.deviceMemory` in GB when the browser reports it. */
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
}

/** The tier a device starts on: touch devices (phones, tablets) and weak machines start low and step up when they can. */
export function initialTierFor(hints: DeviceHints): QualityTier {
  if (hints.coarsePointer) return "low";
  if (hints.deviceMemoryGb !== undefined && hints.deviceMemoryGb <= 2) return "low";
  if (hints.hardwareConcurrency !== undefined && hints.hardwareConcurrency <= 2) return "medium";
  return "high";
}

/** The highest tier auto mode may climb to on this device (phones top out at medium: no tilt-shift, half-res AO). */
export function maxAutoTierFor(hints: DeviceHints): QualityTier {
  return hints.coarsePointer ? "medium" : "high";
}

export function readDeviceHints(
  win: Pick<Window, "matchMedia"> | undefined = globalThis.window,
  nav: Pick<Navigator, "hardwareConcurrency"> & { deviceMemory?: number } | undefined = globalThis.navigator,
): DeviceHints {
  const coarsePointer = !!win && typeof win.matchMedia === "function" && win.matchMedia("(pointer: coarse)").matches;
  const narrowViewport = !!win && typeof win.matchMedia === "function" && win.matchMedia("(max-width: 767px)").matches;
  return { coarsePointer, narrowViewport, deviceMemoryGb: nav?.deviceMemory, hardwareConcurrency: nav?.hardwareConcurrency };
}

/** Effective settings after accessibility overrides: `prefers-reduced-motion` removes the tilt-shift blur (#160). */
export function applyReducedMotion(settings: QualitySettings, reducedMotion: boolean): QualitySettings {
  if (!reducedMotion || !settings.tiltShift) return settings;
  return { ...settings, tiltShift: false };
}

// ── Automatic stepping ───────────────────────────────────────────────────────────────────────────────────────────

/** drei `PerformanceMonitor` factor at/below which the pixel ratio is already at its floor → step the tier down. */
export const STEP_DOWN_FACTOR = 0.2;
/** Factor at/above which the pixel ratio is at its ceiling → try the next tier up. */
export const STEP_UP_FACTOR = 0.9;
/** After stepping up, a step down within this window means the higher tier does not fit: cap auto mode below it. */
export const STEP_UP_PROBATION_MS = 90_000;
/**
 * After a step down, the tier just left is not tried again for this long. A lower tier is cheaper by construction, so it
 * almost always looks "fast enough to go back up" the moment it is entered; without a cooldown the governor re-probes the
 * tier it just failed on after one monitor window (~12 s) and pays a second visible hitch for nothing.
 */
export const STEP_UP_COOLDOWN_MS = 60_000;
/**
 * The monitor's factor moves in float steps of 0.1 (0.5 - 3 x 0.1 = 0.20000000000000004, 0.5 + 4 x 0.1 = 0.8999999999999999),
 * so an exact `<=` / `>=` against 0.2 / 0.9 fires one verdict (2.5 s) late. Compare with this slack.
 */
const FACTOR_EPSILON = 1e-6;

export interface GovernorState {
  tier: QualityTier;
  /** Highest tier auto mode may use (lowered when a step up is reversed within the probation window). */
  ceiling: QualityTier;
  lastStepUpAt: number;
  /** When the tier last went down (a step up is held back for {@link STEP_UP_COOLDOWN_MS} after it). */
  lastStepDownAt: number;
}

export interface GovernorDecision {
  state: GovernorState;
  /** When set, the monitor's factor should be reset to this value after a tier change (restart the DPR ladder). */
  resetFactor?: number;
}

export function createGovernorState(tier: QualityTier, ceiling: QualityTier): GovernorState {
  return { tier, ceiling, lastStepUpAt: Number.NEGATIVE_INFINITY, lastStepDownAt: Number.NEGATIVE_INFINITY };
}

/**
 * Where the pixel ratio was during the window the monitor just judged. The ratio is quantised, so the factor reaches 0.2
 * (or 0.9) one window before the ratio reaches its floor (or cap): the verdict that crosses the threshold was measured one
 * rung short. The tier only moves once the cheap lever has really been pulled all the way (and found wanting).
 */
export interface PixelRatioLadder {
  /** The pixel ratio was at its floor for that window. */
  atFloor: boolean;
  /** The pixel ratio was at its cap for that window. */
  atCap: boolean;
}

/**
 * Two-level adaptive quality: the pixel ratio follows the monitor's factor first (cheap, invisible); only once it
 * bottoms out is the whole tier lowered, and only once it tops out is a higher tier tried again. Hysteresis: a step up
 * waits {@link STEP_UP_COOLDOWN_MS} after a step down, and a step up that is undone within {@link STEP_UP_PROBATION_MS}
 * lowers the auto ceiling, so a tier that does not fit is probed at most once.
 */
export function governTier(
  state: GovernorState,
  factor: number,
  now: number,
  ladder: PixelRatioLadder = { atFloor: true, atCap: true },
): GovernorDecision {
  if (factor <= STEP_DOWN_FACTOR + FACTOR_EPSILON && ladder.atFloor && tierIndex(state.tier) > 0) {
    const tier = stepTier(state.tier, -1);
    const reversedStepUp = now - state.lastStepUpAt < STEP_UP_PROBATION_MS;
    const ceiling = reversedStepUp ? tier : state.ceiling;
    return { state: { tier, ceiling, lastStepUpAt: state.lastStepUpAt, lastStepDownAt: now }, resetFactor: 0.5 };
  }
  const cooledDown = now - state.lastStepDownAt >= STEP_UP_COOLDOWN_MS;
  if (factor >= STEP_UP_FACTOR - FACTOR_EPSILON && ladder.atCap && cooledDown && tierIndex(state.tier) < tierIndex(state.ceiling)) {
    return { state: { ...state, tier: stepTier(state.tier, 1), lastStepUpAt: now }, resetFactor: 0.5 };
  }
  return { state };
}

/**
 * Whether the monitor's verdicts can be trusted, using the renderer's own demand signal rather than the gaps between frames.
 *
 * drei's `PerformanceMonitor` counts frames per window, but the 3D client renders on demand: an idle second between two
 * clicks would read as 1 fps. What separates "idle" from "slow" is not how far apart frames are (a genuinely slow device
 * also has big gaps) but whether the next frame was already *requested* when a frame finished. R3F keeps the number of
 * requested frames in `state.internal.frames`; an animation (or the sim) that calls `invalidate()` from inside a frame
 * leaves it above zero, so the frame loop keeps itself going and the gap to the next frame is pure render cost. A frame that
 * leaves it at zero ends the loop: whatever comes next was woken by an event, and the gap before it is idle time.
 *
 * Callers pass that flag to {@link tick} once per rendered frame. A "chain" is an unbroken run of frames that each requested
 * their successor; verdicts are trusted once the chain is at least `minChainMs` long (the monitor's window is 10 samples of
 * 250 ms), so a short burst of animation between idle periods never counts, however slow or fast it was.
 */
export class FrameContinuity {
  private last: number | undefined;
  private requestedNext = false;
  private chainStart = 0;

  constructor(
    private readonly minChainMs = 2500,
    /** A frame that asked for a successor which then took longer than this was not a render: the tab was hidden or frozen. */
    private readonly maxStallMs = 3000,
  ) {}

  /** Call once per rendered frame, after it rendered: `requestedNext` = another frame was already requested. */
  tick(nowMs: number, requestedNext: boolean): void {
    if (this.last === undefined || !this.requestedNext || nowMs - this.last > this.maxStallMs) this.chainStart = nowMs;
    this.last = nowMs;
    this.requestedNext = requestedNext;
  }

  /** True while frames are being rendered back to back (the demand loop is driving itself) and have been for a full window. */
  continuous(nowMs: number): boolean {
    if (this.last === undefined || !this.requestedNext || nowMs - this.last > this.maxStallMs) return false;
    return nowMs - this.chainStart >= this.minChainMs;
  }
}

/**
 * `?fx=-ao,-bloom,-tilt,-lut,-smaa,-post` switches individual effects off for this page load (QA, screenshots, bug
 * reports, finding which effect costs what on a device). Unknown names are ignored.
 */
export function applyEffectOverrides(settings: QualitySettings, search: string): QualitySettings {
  const raw = new URLSearchParams(search).get("fx");
  if (!raw) return settings;
  const off = new Set(raw.split(",").filter((name) => name.startsWith("-")).map((name) => name.slice(1)));
  if (off.size === 0) return settings;
  return {
    ...settings,
    postprocessing: settings.postprocessing && !off.has("post"),
    ao: settings.ao && !off.has("ao"),
    bloom: settings.bloom && !off.has("bloom"),
    tiltShift: settings.tiltShift && !off.has("tilt"),
    lut: settings.lut && !off.has("lut"),
    smaa: settings.smaa && !off.has("smaa"),
  };
}
