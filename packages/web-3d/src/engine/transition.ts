/**
 * Scene transition timeline (#96): camera dolly + fade, swapping scenes at the midpoint while the screen is fully
 * covered. Pure state machine (no DOM, no three.js) so timing is unit-tested.
 *
 *   out   (0 → 0.5·duration): opacity 0→1, dolly 1→OUT (camera pushes in)
 *   hold  (only while the next scene is still preloading, capped): fully covered
 *   swap  (exactly once)
 *   in    (0.5·duration → duration): opacity 1→0, dolly IN→1 (camera settles back)
 *
 * With assets already cached the whole transition is `durationMs` (default 700 ms, under the 1 s requirement).
 */

export interface TransitionFrame {
  active: boolean;
  /** Fade cover opacity 0..1. */
  opacity: number;
  /** Multiplier on the camera distance (1 = neutral). */
  dolly: number;
  /** True on exactly one frame: the moment to swap scenes. */
  swap: boolean;
  /** True on the frame the transition finished. */
  done: boolean;
}

export const TRANSITION_DURATION_MS = 700;
export const TRANSITION_MAX_HOLD_MS = 3000;
export const DOLLY_OUT = 0.72;
export const DOLLY_IN = 1.32;

const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerpDolly = (a: number, b: number, t: number): number => a + (b - a) * t;

const IDLE: TransitionFrame = { active: false, opacity: 0, dolly: 1, swap: false, done: false };

/** With `prefers-reduced-motion` the dolly goes away and the fade shrinks to a short cut-through (#160). */
export const REDUCED_TRANSITION_DURATION_MS = 160;

export class SceneTransition {
  private reducedMotion = false;
  private phase: "idle" | "out" | "hold" | "in" = "idle";
  private elapsedMs = 0;
  private heldMs = 0;

  constructor(
    private readonly durationMs = TRANSITION_DURATION_MS,
    private readonly maxHoldMs = TRANSITION_MAX_HOLD_MS,
  ) {}

  /** Takes effect on the next `start()`. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  get isActive(): boolean {
    return this.phase !== "idle";
  }

  /** True before the swap has happened (a new target can still replace the pending scene). */
  get isBeforeSwap(): boolean {
    return this.phase === "out" || this.phase === "hold";
  }

  start(): void {
    this.phase = "out";
    this.elapsedMs = 0;
    this.heldMs = 0;
  }

  cancel(): void {
    this.phase = "idle";
  }

  /** Advances by `dtSeconds`. `ready` says whether the next scene finished preloading. */
  advance(dtSeconds: number, ready: boolean): TransitionFrame {
    if (this.phase === "idle") return IDLE;
    const reduced = this.reducedMotion;
    const half = Math.max(1, (reduced ? Math.min(this.durationMs, REDUCED_TRANSITION_DURATION_MS) : this.durationMs) / 2);
    const lerp = reduced ? (_a: number, _b: number, _t: number): number => 1 : lerpDolly;
    let dtMs = Math.max(0, dtSeconds) * 1000;

    if (this.phase === "out") {
      this.elapsedMs += dtMs;
      const t = Math.min(1, this.elapsedMs / half);
      if (t < 1) return { active: true, opacity: easeInOut(t), dolly: lerp(1, DOLLY_OUT, easeInOut(t)), swap: false, done: false };
      this.phase = "hold";
      this.heldMs = 0;
      dtMs = 0; // evaluate the hold on this same frame without counting the leftover time as held
    }

    if (this.phase === "hold") {
      this.heldMs += dtMs;
      if (!ready && this.heldMs < this.maxHoldMs) {
        return { active: true, opacity: 1, dolly: reduced ? 1 : DOLLY_OUT, swap: false, done: false };
      }
      this.phase = "in";
      this.elapsedMs = 0;
      return { active: true, opacity: 1, dolly: reduced ? 1 : DOLLY_IN, swap: true, done: false };
    }

    this.elapsedMs += dtMs;
    const t = Math.min(1, this.elapsedMs / half);
    if (t >= 1) {
      this.phase = "idle";
      return { active: false, opacity: 0, dolly: 1, swap: false, done: true };
    }
    const e = easeInOut(t);
    return { active: true, opacity: 1 - e, dolly: lerp(DOLLY_IN, 1, e), swap: false, done: false };
  }
}
