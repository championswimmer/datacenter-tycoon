/**
 * Single entry point that attaches all camera input to a canvas host element: desktop mouse/keyboard (#92) and touch
 * (#93). Left-click and tap both surface as one `select` event ("select at screen point") that picking (#141) will
 * consume later.
 */
import { DesktopControls } from "./desktopControls.js";
import { createEmitter, type CameraInputTarget, type Emitter, type ScreenSelectEvent } from "./inputEvents.js";
import { TouchControls } from "./touchControls.js";

export interface CameraInputOptions {
  isEnabled?: () => boolean;
  /** Called whenever input moves the camera, so the host can request a frame. */
  onActivity?: () => void;
}

export class CameraInput {
  readonly select: Emitter<ScreenSelectEvent> = createEmitter<ScreenSelectEvent>();
  private readonly desktop: DesktopControls;
  private readonly touch: TouchControls;

  constructor(element: HTMLElement, target: CameraInputTarget, options: CameraInputOptions = {}) {
    this.desktop = new DesktopControls(element, target, {
      ...options,
      onSelect: (clientX, clientY, ndc) =>
        this.select.emit({ clientX, clientY, ndcX: ndc[0], ndcY: ndc[1], pointerType: "mouse" }),
    });
    this.touch = new TouchControls(element, target, {
      ...options,
      onSelect: (clientX, clientY, ndc, pointerType) =>
        this.select.emit({ clientX, clientY, ndcX: ndc[0], ndcY: ndc[1], pointerType }),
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
  }
}
