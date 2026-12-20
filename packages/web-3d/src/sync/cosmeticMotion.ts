/**
 * Pure helpers for cosmetic motion (#101). Everything here is presentation only: never feed gameplay numbers through
 * these, and never read results back into game state.
 */

export type Vec3 = readonly [number, number, number];

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Shortest-arc interpolation between two angles in radians. */
export function lerpAngle(a: number, b: number, t: number): number {
  const delta = ((((b - a) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + delta * t;
}

/** Position in a looping cycle: `(time / period + offset) mod 1`, in [0, 1). `period` is in animation seconds. */
export function phase(animationTime: number, periodSeconds: number, offset = 0): number {
  const cycles = animationTime / periodSeconds + offset;
  return cycles - Math.floor(cycles);
}

/** 0 → 1 → 0 triangle wave over a phase in [0, 1). */
export function pingPong(phaseValue: number): number {
  return 1 - Math.abs(phaseValue * 2 - 1);
}

/** Square-wave blink: `true` for the first `duty` share of each cycle. */
export function blink(animationTime: number, periodSeconds: number, offset = 0, duty = 0.5): boolean {
  return phase(animationTime, periodSeconds, offset) < duty;
}

/** Stable per-entity phase offset in [0, 1) so repeated props do not move or blink in lock-step. */
export function phaseOffsetForId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 100_000) / 100_000;
}

/**
 * A cosmetic position that eases from where it was to where the sim now says it should be, driven by the tick fraction
 * (0 at the start of a day → 1 at the end). Retarget on every new sim snapshot; sample once per frame.
 */
export class PositionTween {
  private fromX: number;
  private fromY: number;
  private fromZ: number;
  private toX: number;
  private toY: number;
  private toZ: number;

  constructor(initial: Vec3) {
    [this.fromX, this.fromY, this.fromZ] = initial;
    [this.toX, this.toY, this.toZ] = initial;
  }

  /** Sets a new destination. The motion starts from the previous destination (the last position the sim reported). */
  retarget(target: Vec3): void {
    this.fromX = this.toX;
    this.fromY = this.toY;
    this.fromZ = this.toZ;
    [this.toX, this.toY, this.toZ] = target;
  }

  /**
   * Writes the position for `tickFraction` into `out` and returns it. Linear by default so velocity stays continuous
   * across day boundaries; pass `smoothstep` for stop-and-go motion.
   */
  sample(
    tickFraction: number,
    out: [number, number, number] = [0, 0, 0],
    ease: (t: number) => number = clamp01,
  ): [number, number, number] {
    const t = ease(tickFraction);
    out[0] = lerp(this.fromX, this.toX, t);
    out[1] = lerp(this.fromY, this.toY, t);
    out[2] = lerp(this.fromZ, this.toZ, t);
    return out;
  }
}
