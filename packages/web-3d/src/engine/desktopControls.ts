/**
 * Desktop camera controls (#92): right/middle-drag pans, the wheel zooms toward the cursor, Q/E rotate in 90° steps,
 * WASD / arrow keys pan. A right click that did not drag is reported separately (`onSecondary`: "cancel"). Keys are ignored while an input, dialog or modal has focus so typing and dialog keyboard
 * handling never move the camera.
 *
 * The decision logic (`keyAction`, `shouldIgnoreKeyboard`, `wheelZoomFactor`) is pure and tested; `DesktopControls`
 * only wires DOM events to it.
 */
import { clientToNdc, type CameraInputTarget } from "./inputEvents.js";

export type KeyAction =
  | { kind: "pan"; right: number; up: number }
  | { kind: "rotate"; steps: number };

/** Camera pan speed while a key is held, in fractions of the current camera distance per second. */
export const KEY_PAN_SPEED = 0.7;
/** Wheel sensitivity: `factor = exp(-delta · k)`. */
const WHEEL_ZOOM_K = 0.0016;
/** Browsers synthesise `ctrlKey` wheel events for trackpad pinch with tiny deltas; boost them. */
const PINCH_WHEEL_BOOST = 6;

/** Maps `KeyboardEvent.key`/`code` to a camera action; `null` for unrelated keys. Q = view counter-clockwise, E = clockwise. */
export function keyAction(key: string): KeyAction | null {
  switch (key.toLowerCase()) {
    case "w":
    case "arrowup":
      return { kind: "pan", right: 0, up: 1 };
    case "s":
    case "arrowdown":
      return { kind: "pan", right: 0, up: -1 };
    case "a":
    case "arrowleft":
      return { kind: "pan", right: -1, up: 0 };
    case "d":
    case "arrowright":
      return { kind: "pan", right: 1, up: 0 };
    case "q":
      return { kind: "rotate", steps: -1 };
    case "e":
      return { kind: "rotate", steps: 1 };
    default:
      return null;
  }
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';

/** Minimal structural view of an element so the check is testable without a full DOM. */
export interface FocusTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/**
 * True when keyboard input belongs to someone else: a form control or contenteditable, anything inside a dialog, or
 * any open modal in the document (so keys pressed with focus on `<body>` behind a modal are ignored too).
 */
export function shouldIgnoreKeyboard(
  target: FocusTargetLike | null | undefined,
  activeElement: FocusTargetLike | null | undefined,
  doc: { querySelector(selector: string): unknown } | null | undefined,
): boolean {
  for (const el of [target, activeElement]) {
    if (!el) continue;
    if (el.tagName && EDITABLE_TAGS.has(el.tagName.toUpperCase())) return true;
    if (el.isContentEditable) return true;
    if (el.closest?.(DIALOG_SELECTOR)) return true;
  }
  return Boolean(doc?.querySelector(DIALOG_SELECTOR));
}

/** Normalises a wheel event to a multiplicative zoom factor (`>1` zooms in). */
export function wheelZoomFactor(deltaY: number, deltaMode: number, ctrlKey = false): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const clamped = Math.max(-600, Math.min(600, pixels));
  return Math.exp(-clamped * WHEEL_ZOOM_K * (ctrlKey ? PINCH_WHEEL_BOOST : 1));
}

export interface DesktopControlsOptions {
  /** Disable all input (e.g. during a scene transition). */
  isEnabled?: () => boolean;
  /** Fired when the user interacts, so the host can render. */
  onActivity?: () => void;
  /** Left click without drag (mouse "select at screen point"). */
  onSelect?: (clientX: number, clientY: number, ndc: [number, number]) => void;
  /** Right click without drag. A right drag only pans. */
  onSecondary?: () => void;
  doc?: Document;
  /** On a Mac, Control + left click is the right click (default: read from the browser). */
  isMac?: boolean;
}

const CLICK_SLOP_PX = 5;

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);
}

export class DesktopControls {
  private readonly keysDown = new Set<string>();
  private panPointerId: number | null = null;
  /** The right button's press point, while it has not moved far enough to be a drag. */
  private secondary: { x: number; y: number } | null = null;
  private lastX = 0;
  private lastY = 0;
  private press: { id: number; x: number; y: number; moved: boolean } | null = null;
  private readonly doc: Document;
  private readonly isMac: boolean;
  private disposed = false;

  constructor(
    private readonly element: HTMLElement,
    private readonly target: CameraInputTarget,
    private readonly options: DesktopControlsOptions = {},
  ) {
    this.doc = options.doc ?? element.ownerDocument;
    this.isMac = options.isMac ?? isMacPlatform();
    element.addEventListener("pointerdown", this.onPointerDown);
    element.addEventListener("pointermove", this.onPointerMove);
    element.addEventListener("pointerup", this.onPointerUp);
    element.addEventListener("pointercancel", this.onPointerCancel);
    element.addEventListener("wheel", this.onWheel, { passive: false });
    element.addEventListener("contextmenu", this.onContextMenu);
    this.doc.addEventListener("keydown", this.onKeyDown);
    this.doc.addEventListener("keyup", this.onKeyUp);
    globalThis.addEventListener?.("blur", this.onBlur);
  }

  /** True while a pan key is held; the host keeps rendering and calls `update` each frame. */
  get isKeyPanning(): boolean {
    return this.keysDown.size > 0;
  }

  /** Applies held-key panning for this frame. Returns `true` while keys are held. */
  update(dt: number): boolean {
    if (this.keysDown.size === 0) return false;
    if (this.options.isEnabled && !this.options.isEnabled()) return true;
    let right = 0;
    let up = 0;
    for (const key of this.keysDown) {
      const action = keyAction(key);
      if (action?.kind === "pan") {
        right += action.right;
        up += action.up;
      }
    }
    if (right !== 0 || up !== 0) {
      const length = Math.hypot(right, up);
      const amount = this.target.getState().distance * KEY_PAN_SPEED * dt;
      this.target.panByDirection(right / length, up / length, amount);
    }
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.element.removeEventListener("pointerdown", this.onPointerDown);
    this.element.removeEventListener("pointermove", this.onPointerMove);
    this.element.removeEventListener("pointerup", this.onPointerUp);
    this.element.removeEventListener("pointercancel", this.onPointerCancel);
    this.element.removeEventListener("wheel", this.onWheel);
    this.element.removeEventListener("contextmenu", this.onContextMenu);
    this.doc.removeEventListener("keydown", this.onKeyDown);
    this.doc.removeEventListener("keyup", this.onKeyUp);
    globalThis.removeEventListener?.("blur", this.onBlur);
    this.keysDown.clear();
  }

  private enabled(): boolean {
    return !this.options.isEnabled || this.options.isEnabled();
  }

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse" || !this.enabled()) return;
    // macOS reports Control + click as the left button with `ctrlKey`; it means the right button, not "place a rack".
    const right = event.button === 2 || (this.isMac && event.button === 0 && event.ctrlKey);
    if (right || event.button === 1) {
      event.preventDefault();
      this.panPointerId = event.pointerId;
      this.secondary = right ? { x: event.clientX, y: event.clientY } : null;
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      this.element.setPointerCapture?.(event.pointerId);
    } else if (event.button === 0) {
      this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse") return;
    if (this.press && this.press.id === event.pointerId && !this.press.moved) {
      if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > CLICK_SLOP_PX) this.press.moved = true;
    }
    if (this.panPointerId !== event.pointerId || !this.enabled()) return;
    if (this.secondary && Math.hypot(event.clientX - this.secondary.x, event.clientY - this.secondary.y) > CLICK_SLOP_PX) this.secondary = null;
    const dx = event.clientX - this.lastX;
    const dy = event.clientY - this.lastY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.target.panByPixels(dx, dy);
    this.options.onActivity?.();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType !== "mouse") return;
    if (this.panPointerId === event.pointerId) {
      this.panPointerId = null;
      this.element.releasePointerCapture?.(event.pointerId);
      const clicked = this.secondary !== null;
      this.secondary = null;
      if (clicked && this.enabled()) this.options.onSecondary?.();
      return;
    }
    const press = this.press;
    this.press = null;
    if (press && press.id === event.pointerId && !press.moved && event.button === 0 && this.enabled()) {
      const ndc = clientToNdc(event.clientX, event.clientY, this.element.getBoundingClientRect());
      this.options.onSelect?.(event.clientX, event.clientY, ndc);
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.panPointerId === event.pointerId) {
      this.panPointerId = null;
      this.secondary = null;
    }
    if (this.press?.id === event.pointerId) this.press = null;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    // Always swallow the wheel over the canvas so the page never scrolls or browser-zooms underneath.
    event.preventDefault();
    if (!this.enabled()) return;
    const ndc = clientToNdc(event.clientX, event.clientY, this.element.getBoundingClientRect());
    this.target.zoomBy(wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey), ndc);
    this.options.onActivity?.();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // A widget that used the key (arrows in the build bar or the selection list) must not move the camera too.
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const action = keyAction(event.key);
    if (!action) return;
    if (shouldIgnoreKeyboard(event.target as FocusTargetLike | null, this.doc.activeElement as FocusTargetLike | null, this.doc)) {
      return;
    }
    if (!this.enabled()) return;
    if (action.kind === "rotate") {
      if (!event.repeat) {
        this.target.rotateSteps(action.steps);
        this.options.onActivity?.();
      }
      event.preventDefault();
      return;
    }
    event.preventDefault(); // stop arrow keys scrolling the page
    const wasEmpty = this.keysDown.size === 0;
    this.keysDown.add(event.key.toLowerCase());
    if (wasEmpty) this.options.onActivity?.();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.panPointerId = null;
    this.secondary = null;
    this.press = null;
  };
}
