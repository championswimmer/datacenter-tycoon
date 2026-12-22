/**
 * Single entry point that attaches all camera input to a canvas host element: desktop mouse/keyboard (#92) and touch
 * (#93). Left-click and tap both surface as one `select` event ("select at screen point") consumed by picking (#141);
 * a right click without a drag surfaces as `cancel`.
 */
import { DesktopControls } from "./desktopControls.js";
import { DoubleSelectDetector } from "./doubleSelect.js";
import { createEmitter, type CameraInputTarget, type Emitter, type ScreenSelectEvent } from "./inputEvents.js";
import { TouchControls } from "./touchControls.js";

export interface CameraInputOptions {
  isEnabled?: () => boolean;
  /** Called whenever input moves the camera, so the host can request a frame. */
  onActivity?: () => void;
  /** Clock for double-click timing (default `performance.now`); injectable for tests. */
  now?: () => number;
}

export class CameraInput {
  readonly select: Emitter<ScreenSelectEvent> = createEmitter<ScreenSelectEvent>();
  readonly cancel: Emitter<void> = createEmitter<void>();
  private readonly desktop: DesktopControls;
  private readonly touch: TouchControls;

  private readonly doubles = new DoubleSelectDetector();

  constructor(element: HTMLElement, target: CameraInputTarget, options: CameraInputOptions = {}) {
    const now = options.now ?? (() => performance.now());
    // Any camera movement between two selects (drag, pinch, twist, wheel, key pan) breaks a would-be double.
    const merged = {
      ...options,
      onActivity: () => {
        this.doubles.reset();
        options.onActivity?.();
      },
    };
    this.desktop = new DesktopControls(element, target, {
      ...merged,
      onSecondary: () => this.cancel.emit(),
      onSelect: (clientX, clientY, ndc) =>
        this.select.emit({
          clientX,
          clientY,
          ndcX: ndc[0],
          ndcY: ndc[1],
          pointerType: "mouse",
          clickCount: this.doubles.register(clientX, clientY, now(), "mouse"),
        }),
    });
    this.touch = new TouchControls(element, target, {
      ...merged,
      now,
      onSelect: (clientX, clientY, ndc, pointerType) =>
        this.select.emit({
          clientX,
          clientY,
          ndcX: ndc[0],
          ndcY: ndc[1],
          pointerType,
          clickCount: this.doubles.register(clientX, clientY, now(), pointerType),
        }),
    });
  }

  /** Applies held-key panning; returns `true` while keys are held (keep rendering). */
  update(dt: number): boolean {
    return this.desktop.update(dt);
  }

  dispose(): void {
    this.desktop.dispose();
    this.touch.dispose();
    this.select.clear();
    this.cancel.clear();
  }
}
