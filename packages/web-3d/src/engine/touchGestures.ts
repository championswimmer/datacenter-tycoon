/**
 * Touch gesture recogniser (#93). Pure state machine over pointer positions — no DOM — so it is unit-tested directly.
 *
 * - One finger: drag pans; a short, still touch is a **tap** (select at the screen point).
 * - Two fingers: pinch zooms, moving the midpoint pans, and a **twist** snaps the rotation to 90° steps: each time the
 *   accumulated finger rotation passes ~50° one step fires and the accumulator drops by 90°.
 * - A tap is cancelled the moment a second finger lands or the finger moves beyond the slop radius.
 */

export const TAP_SLOP_PX = 10;
export const TAP_MAX_MS = 350;
/**
 * Accumulated twist (radians) that fires one 90° step. Slightly past half a quarter turn (45°) on purpose: browsers
 * deliver the two fingers' moves one at a time, so the measured angle wobbles by a few degrees mid-update; the margin
 * is hysteresis that stops a +1 step being immediately followed by a spurious −1.
 */
export const TWIST_STEP_THRESHOLD_RAD = (50 * Math.PI) / 180;

export interface TouchGestureHandlers {
  /** Screen-space pan in CSS pixels (dragging right = positive dx). */
  onPan(dxPx: number, dyPx: number): void;
  /** `factor > 1` zooms in (fingers spread); `cx/cy` is the pinch midpoint in client coordinates. */
  onPinch(factor: number, cx: number, cy: number): void;
  /** `steps` is +1 for a clockwise twist on screen, −1 for counter-clockwise. */
  onTwist(steps: number): void;
  onTap(clientX: number, clientY: number): void;
}

interface Point {
  x: number;
  y: number;
}

interface Tracked extends Point {
  startX: number;
  startY: number;
  startTime: number;
}

export class TouchGestureTracker {
  private readonly pointers = new Map<number, Tracked>();
  /** Set once a second finger lands; suppresses taps until all fingers lift. */
  private multiTouch = false;
  private dragging = false;
  private twistAccum = 0;
  private lastDistance = 0;
  private lastAngle = 0;
  private lastCentre: Point = { x: 0, y: 0 };

  constructor(private readonly handlers: TouchGestureHandlers) {}

  get activePointerCount(): number {
    return this.pointers.size;
  }

  pointerDown(id: number, x: number, y: number, time: number): void {
    if (this.pointers.size >= 2) return; // ignore a third finger
    this.pointers.set(id, { x, y, startX: x, startY: y, startTime: time });
    if (this.pointers.size === 2) {
      this.multiTouch = true;
      this.dragging = false;
      this.twistAccum = 0;
      this.resetTwoFingerBaseline();
    }
  }

  pointerMove(id: number, x: number, y: number): void {
    const pointer = this.pointers.get(id);
    if (!pointer) return;
    if (this.pointers.size === 1) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      pointer.x = x;
      pointer.y = y;
      if (!this.dragging) {
        if (Math.hypot(x - pointer.startX, y - pointer.startY) <= TAP_SLOP_PX) return;
        this.dragging = true;
        // Apply the distance travelled so far so the pan does not lag the finger by the slop radius.
        this.handlers.onPan(x - pointer.startX, y - pointer.startY);
        return;
      }
      this.handlers.onPan(dx, dy);
      return;
    }
    pointer.x = x;
    pointer.y = y;
    this.updateTwoFinger();
  }

  pointerUp(id: number, time: number): void {
    const pointer = this.pointers.get(id);
    if (!pointer) return;
    const wasSingle = this.pointers.size === 1;
    this.pointers.delete(id);
    if (wasSingle) {
      const isTap =
        !this.multiTouch && !this.dragging && time - pointer.startTime <= TAP_MAX_MS &&
        Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) <= TAP_SLOP_PX;
      this.multiTouch = false;
      this.dragging = false;
      if (isTap) this.handlers.onTap(pointer.x, pointer.y);
      return;
    }
    // One finger remains after a two-finger gesture: continue as a plain pan, never as a tap.
    this.twistAccum = 0;
    this.dragging = true;
  }

  pointerCancel(id: number): void {
    this.pointers.delete(id);
    if (this.pointers.size === 0) {
      this.multiTouch = false;
      this.dragging = false;
      this.twistAccum = 0;
    }
  }

  reset(): void {
    this.pointers.clear();
    this.multiTouch = false;
    this.dragging = false;
    this.twistAccum = 0;
  }

  private pair(): [Tracked, Tracked] {
    const [a, b] = [...this.pointers.values()];
    return [a!, b!];
  }

  private resetTwoFingerBaseline(): void {
    const [a, b] = this.pair();
    this.lastDistance = Math.hypot(b.x - a.x, b.y - a.y);
    this.lastAngle = Math.atan2(b.y - a.y, b.x - a.x);
    this.lastCentre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private updateTwoFinger(): void {
    const [a, b] = this.pair();
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

    if (this.lastDistance > 1 && distance > 1) {
      const factor = distance / this.lastDistance;
      if (Math.abs(factor - 1) > 1e-4) this.handlers.onPinch(factor, centre.x, centre.y);
    }

    const panX = centre.x - this.lastCentre.x;
    const panY = centre.y - this.lastCentre.y;
    if (panX !== 0 || panY !== 0) this.handlers.onPan(panX, panY);

    // Shortest signed angle change; screen y points down, so a positive delta is clockwise on screen.
    let delta = angle - this.lastAngle;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    this.twistAccum += delta;
    while (this.twistAccum >= TWIST_STEP_THRESHOLD_RAD) {
      this.handlers.onTwist(1);
      this.twistAccum -= Math.PI / 2;
    }
    while (this.twistAccum <= -TWIST_STEP_THRESHOLD_RAD) {
      this.handlers.onTwist(-1);
      this.twistAccum += Math.PI / 2;
    }

    this.lastDistance = distance;
    this.lastAngle = angle;
    this.lastCentre = centre;
  }
}
