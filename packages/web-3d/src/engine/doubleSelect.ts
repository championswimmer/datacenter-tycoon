/**
 * Double-click / double-tap detection for "select at screen point". Pure (no DOM, injectable clock), so the timing and
 * movement rules are unit-tested directly.
 *
 * A select counts as the *second* of a double when it follows the previous select of the same pointer type within the
 * time window and lands within the slop radius of it. The first select is never delayed: a single tap still fires at
 * once and the double just arrives as a second event with `clickCount: 2`. Anything that moves the camera between the
 * two (a drag, pinch, twist, wheel or key pan) calls `reset()`, so a double never straddles a gesture. After a double the
 * chain restarts, so a triple does not fire twice.
 *
 * Whether both selects hit the *same target* is a scene question and is decided one layer up (the interaction layer
 * compares pick keys); this module only knows about time, distance and pointer type.
 */

export interface DoubleSelectLimits {
  /** Max milliseconds between the two selects. */
  windowMs: number;
  /** Max distance in CSS pixels between the two selects. */
  slopPx: number;
}

/** Touch is sloppier (fat finger, no hover) but quicker; a mouse double-click is tighter in space. */
export const DOUBLE_SELECT_TOUCH: DoubleSelectLimits = { windowMs: 300, slopPx: 24 };
export const DOUBLE_SELECT_MOUSE: DoubleSelectLimits = { windowMs: 400, slopPx: 8 };

export type SelectPointerType = "mouse" | "touch" | "pen";

export function doubleSelectLimits(pointerType: SelectPointerType): DoubleSelectLimits {
  return pointerType === "mouse" ? DOUBLE_SELECT_MOUSE : DOUBLE_SELECT_TOUCH;
}

export class DoubleSelectDetector {
  private last: { x: number; y: number; time: number; pointerType: SelectPointerType } | null = null;

  /** Registers a select and returns 1 for a plain select, 2 when it completes a double. */
  register(clientX: number, clientY: number, time: number, pointerType: SelectPointerType): 1 | 2 {
    const last = this.last;
    const limits = doubleSelectLimits(pointerType);
    if (
      last &&
      last.pointerType === pointerType &&
      time - last.time >= 0 &&
      time - last.time <= limits.windowMs &&
      Math.hypot(clientX - last.x, clientY - last.y) <= limits.slopPx
    ) {
      this.last = null;
      return 2;
    }
    this.last = { x: clientX, y: clientY, time, pointerType };
    return 1;
  }

  /** Forget the pending first select (the camera moved, the scene changed, input was blocked). */
  reset(): void {
    this.last = null;
  }
}
