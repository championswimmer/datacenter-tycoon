/**
 * Zoom-out exit: pushing the zoom-out gesture (wheel, trackpad pinch, two-finger pinch) past the scene's furthest zoom
 * for long enough leaves the scene for its parent (datacenter hall → its region). The decision is pure and tested here;
 * `Engine` feeds it the overshoot and navigates when it fires.
 *
 * Overshoot is measured in log-zoom units: a zoom-out event with factor `f < 1` that arrives while the camera already
 * sits at its furthest zoom adds `-ln(f)`. Guards against accidents:
 *  - a threshold larger than any single wheel event (`wheelZoomFactor` clamps one event to ≈0.96 log units),
 *  - a short hold: the streak must have lasted `HOLD_MS` before it can fire (a debounce, so a flick does not exit),
 *  - the streak is forgotten after `IDLE_RESET_MS` without overshoot, or at once on any zoom-in / non-overshoot,
 *  - after firing (or after a scene change) a `COOLDOWN_MS` lockout, so arriving in the parent never bounces back.
 */

/** Accumulated overshoot (log-zoom units) needed to exit; ≈ a 3× pinch or ~7 ordinary wheel notches. */
export const EXIT_THRESHOLD = 1.1;
/** The overshoot streak must have lasted this long before it can fire. */
export const EXIT_HOLD_MS = 250;
/** No overshoot for this long forgets the streak. */
export const EXIT_IDLE_RESET_MS = 450;
/** Lockout after firing / entering a scene. */
export const EXIT_COOLDOWN_MS = 1500;

export class ZoomOutExitDetector {
  private accumulated = 0;
  private streakStart: number | null = null;
  private lastOvershoot = 0;
  private lockedUntil = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly threshold = EXIT_THRESHOLD,
    private readonly holdMs = EXIT_HOLD_MS,
    private readonly idleResetMs = EXIT_IDLE_RESET_MS,
    private readonly cooldownMs = EXIT_COOLDOWN_MS,
  ) {}

  /** Adds overshoot (log-zoom units, > 0). Returns `true` when the exit should happen now. */
  overshoot(amount: number, now: number): boolean {
    if (!(amount > 0) || now < this.lockedUntil) return false;
    this.expire(now);
    if (this.streakStart === null) this.streakStart = now;
    this.accumulated += amount;
    this.lastOvershoot = now;
    return this.poll(now);
  }

  /** Re-evaluates without new input (a streak that crossed the threshold before the hold elapsed). */
  poll(now: number): boolean {
    this.expire(now);
    if (this.streakStart === null || now < this.lockedUntil) return false;
    if (this.accumulated < this.threshold || now - this.streakStart < this.holdMs) return false;
    this.reset();
    this.lockedUntil = now + this.cooldownMs;
    return true;
  }

  /** Forgets the streak (zoom in, camera not at the furthest zoom, other gesture). */
  reset(): void {
    this.accumulated = 0;
    this.streakStart = null;
  }

  /** Forgets the streak and ignores overshoot for the cooldown (after navigating or entering a scene). */
  lock(now: number): void {
    this.reset();
    this.lockedUntil = now + this.cooldownMs;
  }

  /** 0..1 towards the exit, for a hint; 0 when idle or locked. */
  progress(now: number): number {
    this.expire(now);
    if (this.streakStart === null || now < this.lockedUntil) return 0;
    return Math.min(1, this.accumulated / this.threshold);
  }

  /** A streak is in progress (the host should keep polling frames). */
  isActive(now: number): boolean {
    this.expire(now);
    return this.streakStart !== null;
  }

  private expire(now: number): void {
    if (this.streakStart !== null && now - this.lastOvershoot > this.idleResetMs) this.reset();
  }
}
