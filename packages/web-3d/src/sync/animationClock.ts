/**
 * Cosmetic animation clock (#101).
 *
 * The sim advances in discrete daily subticks; `tickFractionStore` (fed by the tick driver every animation frame)
 * says how far through the current day we are, and is 0 while paused. Scenes use this clock to animate *cosmetic*
 * things smoothly between subticks — workers walking, vehicles driving, LEDs blinking:
 *
 * - `animationTime` advances at the game speed multiplier (1×/2×/3×) and is **frozen while paused** — it never snaps
 *   back, so a paused scene holds its pose.
 * - `tickFraction` is the store's fraction while running and the last running value while paused (the store itself
 *   reports 0 when paused, which would make interpolated motion jump back to the start of the day).
 *
 * Hard rule: gameplay numbers (cash, capacity, power, health, counts, …) are never interpolated or read from this
 * clock. It only drives presentation.
 */

/** Where the per-frame day fraction comes from. In the app this is `tickFractionStore`. */
import { prefersReducedMotion } from "../engine/motionPrefs.js";

export interface TickFractionSource {
  get(): number;
  subscribe(listener: () => void): () => void;
}

/** The part of `GameState.game` the clock needs (`speed === 0` also means paused). */
export interface ClockSimState {
  speed: number;
  paused: boolean;
}

export interface ClockFrame {
  /** Seconds of sim-scaled animation time since the clock started; frozen while paused. */
  animationTime: number;
  /** Sim-scaled seconds elapsed since the previous frame (0 while paused). */
  deltaTime: number;
  /** Progress (0..1) through the current day; held at its last running value while paused. */
  tickFraction: number;
  /** Speed multiplier in effect (0 while paused). */
  speed: number;
  paused: boolean;
}

export interface AnimationClockOptions {
  source: TickFractionSource;
  /** Largest real-time step (ms) a single frame may advance; protects against tab-sleep jumps. Default 100. */
  maxFrameMs?: number;
  /** Returns true when cosmetic motion must stop (workers walking, vehicles, LED blink). Default: `prefersReducedMotion`. */
  reducedMotion?: () => boolean;
}

export const DEFAULT_MAX_FRAME_MS = 100;

/** Effective speed multiplier for a sim state: 0 when paused. */
export function speedMultiplier(sim: ClockSimState): number {
  return sim.paused || sim.speed <= 0 ? 0 : sim.speed;
}

export class AnimationClock {
  /** `prefers-reduced-motion` freezes cosmetic motion like a paused game does (#160); injectable for tests. */
  private readonly reducedMotion: () => boolean;
  private readonly source: TickFractionSource;
  private readonly maxFrameMs: number;
  private multiplier = 0;
  private time = 0;
  private lastNowMs: number | undefined;
  private heldFraction = 0;
  private frame: ClockFrame = { animationTime: 0, deltaTime: 0, tickFraction: 0, speed: 0, paused: true };
  private unsubscribe: (() => void) | undefined;

  constructor(options: AnimationClockOptions) {
    this.source = options.source;
    this.maxFrameMs = options.maxFrameMs ?? DEFAULT_MAX_FRAME_MS;
    this.reducedMotion = options.reducedMotion ?? prefersReducedMotion;
  }

  /** Feed the latest `state.game` (call on every store change; cheap). */
  setSim(sim: ClockSimState): void {
    this.multiplier = speedMultiplier(sim);
  }

  /** True while time advances (not paused). Scenes use this to keep requesting frames under `frameloop="demand"`. */
  get running(): boolean {
    return this.effectiveMultiplier > 0;
  }

  private get effectiveMultiplier(): number {
    return this.reducedMotion() ? 0 : this.multiplier;
  }

  get animationTime(): number {
    return this.time;
  }

  /**
   * Advances the clock to `nowMs` (e.g. `performance.now()` or the rAF timestamp) and returns the frame. The returned
   * object is reused between calls; copy values you need to keep.
   */
  frameAt(nowMs: number): ClockFrame {
    const elapsedMs = this.lastNowMs === undefined ? 0 : Math.min(Math.max(nowMs - this.lastNowMs, 0), this.maxFrameMs);
    this.lastNowMs = nowMs;
    const multiplier = this.effectiveMultiplier;
    const deltaTime = (elapsedMs / 1000) * multiplier;
    this.time += deltaTime;

    if (multiplier > 0) this.heldFraction = clampFraction(this.source.get());

    const frame = this.frame;
    frame.animationTime = this.time;
    frame.deltaTime = deltaTime;
    frame.tickFraction = this.heldFraction;
    frame.speed = multiplier;
    frame.paused = multiplier === 0;
    return frame;
  }

  /**
   * Calls `listener` whenever the store's fraction changes (to `invalidate()` a demand-driven render loop).
   * Replaces any previous subscription. Returns the unsubscribe function.
   */
  onFractionChange(listener: () => void): () => void {
    this.unsubscribe?.();
    this.unsubscribe = this.source.subscribe(() => {
      if (this.running) listener();
    });
    return () => {
      this.unsubscribe?.();
      this.unsubscribe = undefined;
    };
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
}

function clampFraction(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
