/**
 * DOM wiring for touch input (#93): feeds pointer events of `pointerType === "touch"` (and pen) into the pure
 * `TouchGestureTracker` and drives the camera rig. The canvas element gets `touch-action: none` so the browser never
 * scrolls, pans or zooms the page inside it.
 */
import { clientToNdc, type CameraInputTarget } from "./inputEvents.js";
import { TouchGestureTracker } from "./touchGestures.js";

export interface TouchControlsOptions {
  isEnabled?: () => boolean;
  onActivity?: () => void;
  /** Tap at a screen point (`ndc` ready for picking). */
  onSelect?: (clientX: number, clientY: number, ndc: [number, number], pointerType: "touch" | "pen") => void;
  now?: () => number;
}

export class TouchControls {
  private readonly tracker: TouchGestureTracker;
  private readonly now: () => number;
  private readonly previousTouchAction: string;
  private disposed = false;
  private pointerType: "touch" | "pen" = "touch";

  constructor(
    private readonly element: HTMLElement,
    private readonly target: CameraInputTarget,
    private readonly options: TouchControlsOptions = {},
  ) {
    this.now = options.now ?? (() => performance.now());
    this.previousTouchAction = element.style.touchAction ?? "";
    element.style.touchAction = "none";
    this.tracker = new TouchGestureTracker({
      onPan: (dx, dy) => {
        this.target.panByPixels(dx, dy);
        this.options.onActivity?.();
      },
      onPinch: (factor, cx, cy) => {
        this.target.zoomBy(factor, clientToNdc(cx, cy, this.element.getBoundingClientRect()));
        this.options.onActivity?.();
      },
      onTwist: (steps) => {
        this.target.rotateSteps(steps);
        this.options.onActivity?.();
      },
      onTap: (x, y) => {
        const ndc = clientToNdc(x, y, this.element.getBoundingClientRect());
        this.options.onSelect?.(x, y, ndc, this.pointerType);
      },
    });
    element.addEventListener("pointerdown", this.onDown);
    element.addEventListener("pointermove", this.onMove);
    element.addEventListener("pointerup", this.onUp);
    element.addEventListener("pointercancel", this.onCancel);
    element.addEventListener("gesturestart", this.preventDefault as EventListener); // iOS Safari page-pinch
    element.addEventListener("gesturechange", this.preventDefault as EventListener);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.element.removeEventListener("pointerdown", this.onDown);
    this.element.removeEventListener("pointermove", this.onMove);
    this.element.removeEventListener("pointerup", this.onUp);
    this.element.removeEventListener("pointercancel", this.onCancel);
    this.element.removeEventListener("gesturestart", this.preventDefault as EventListener);
    this.element.removeEventListener("gesturechange", this.preventDefault as EventListener);
    this.element.style.touchAction = this.previousTouchAction;
    this.tracker.reset();
  }

  private isTouchLike(event: PointerEvent): boolean {
    return event.pointerType === "touch" || event.pointerType === "pen";
  }

  private readonly preventDefault = (event: Event): void => {
    event.preventDefault();
  };

  private readonly onDown = (event: PointerEvent): void => {
    if (!this.isTouchLike(event)) return;
    if (this.options.isEnabled && !this.options.isEnabled()) return;
    this.pointerType = event.pointerType === "pen" ? "pen" : "touch";
    this.element.setPointerCapture?.(event.pointerId);
    this.tracker.pointerDown(event.pointerId, event.clientX, event.clientY, this.now());
  };

  private readonly onMove = (event: PointerEvent): void => {
    if (!this.isTouchLike(event)) return;
    if (this.options.isEnabled && !this.options.isEnabled()) return;
    this.tracker.pointerMove(event.pointerId, event.clientX, event.clientY);
  };

  private readonly onUp = (event: PointerEvent): void => {
    if (!this.isTouchLike(event)) return;
    this.element.releasePointerCapture?.(event.pointerId);
    this.tracker.pointerUp(event.pointerId, this.now());
  };

  private readonly onCancel = (event: PointerEvent): void => {
    if (!this.isTouchLike(event)) return;
    this.tracker.pointerCancel(event.pointerId);
  };
}
