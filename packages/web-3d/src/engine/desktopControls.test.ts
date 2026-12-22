import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopControls, KEY_PAN_SPEED, keyAction, shouldIgnoreKeyboard, wheelZoomFactor } from "./desktopControls.js";
import type { CameraInputTarget } from "./inputEvents.js";

describe("keyAction", () => {
  it("maps WASD and arrows to screen-relative pans and Q/E to opposite rotations", () => {
    expect(keyAction("w")).toEqual({ kind: "pan", right: 0, up: 1 });
    expect(keyAction("ArrowUp")).toEqual({ kind: "pan", right: 0, up: 1 });
    expect(keyAction("S")).toEqual({ kind: "pan", right: 0, up: -1 });
    expect(keyAction("a")).toEqual({ kind: "pan", right: -1, up: 0 });
    expect(keyAction("ArrowRight")).toEqual({ kind: "pan", right: 1, up: 0 });
    expect(keyAction("q")).toEqual({ kind: "rotate", steps: -1 });
    expect(keyAction("E")).toEqual({ kind: "rotate", steps: 1 });
    expect(keyAction("x")).toBeNull();
    expect(keyAction("Enter")).toBeNull();
  });
});

describe("wheelZoomFactor", () => {
  it("zooms in on scroll up and out on scroll down, symmetrically", () => {
    expect(wheelZoomFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, 0)).toBeLessThan(1);
    expect(wheelZoomFactor(-100, 0) * wheelZoomFactor(100, 0)).toBeCloseTo(1, 9);
  });

  it("normalises line/page delta modes, clamps huge deltas and boosts trackpad pinch", () => {
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-48, 0), 9);
    expect(wheelZoomFactor(-1e6, 0)).toBeCloseTo(wheelZoomFactor(-600, 0), 9);
    expect(wheelZoomFactor(-2, 0, true)).toBeGreaterThan(wheelZoomFactor(-2, 0, false));
  });
});

describe("shouldIgnoreKeyboard", () => {
  const plain = { tagName: "DIV", closest: () => null };
  const doc = (open: boolean) => ({ querySelector: () => (open ? {} : null) });

  it("ignores form controls and contenteditable", () => {
    for (const tagName of ["INPUT", "textarea", "SELECT"]) {
      expect(shouldIgnoreKeyboard({ tagName }, null, doc(false))).toBe(true);
    }
    expect(shouldIgnoreKeyboard({ tagName: "DIV", isContentEditable: true }, null, doc(false))).toBe(true);
  });

  it("ignores anything inside a dialog or aria-modal, via target or active element", () => {
    const inDialog = { tagName: "BUTTON", closest: (s: string) => (s.includes('role="dialog"') ? {} : null) };
    expect(shouldIgnoreKeyboard(inDialog, null, doc(false))).toBe(true);
    expect(shouldIgnoreKeyboard(plain, inDialog, doc(false))).toBe(true);
  });

  it("ignores keys while any modal is open even when focus is on the body", () => {
    expect(shouldIgnoreKeyboard({ tagName: "BODY", closest: () => null }, null, doc(true))).toBe(true);
  });

  it("lets keys through otherwise", () => {
    expect(shouldIgnoreKeyboard(plain, plain, doc(false))).toBe(false);
    expect(shouldIgnoreKeyboard(null, null, null)).toBe(false);
  });
});

function fakeTarget() {
  const calls: Array<[string, ...unknown[]]> = [];
  const target: CameraInputTarget = {
    panByPixels: (...a) => void calls.push(["panByPixels", ...a]),
    panByDirection: (...a) => void calls.push(["panByDirection", ...a]),
    rotateSteps: (...a) => void calls.push(["rotateSteps", ...a]),
    zoomBy: (...a) => void calls.push(["zoomBy", ...a]),
    getState: () => ({ distance: 100 }),
  };
  return { target, calls };
}

function pointer(type: string, init: Record<string, unknown>): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init }) as unknown as Record<string, unknown>;
  event.pointerId = (init.pointerId as number) ?? 1;
  event.pointerType = (init.pointerType as string) ?? "mouse";
  return event as unknown as PointerEvent;
}

describe("DesktopControls", () => {
  let element: HTMLDivElement;
  let controls: DesktopControls;
  let target: ReturnType<typeof fakeTarget>;
  let onSelect: ReturnType<typeof vi.fn>;
  let onActivity: ReturnType<typeof vi.fn>;
  let enabled = true;

  beforeEach(() => {
    enabled = true;
    element = document.createElement("div");
    document.body.appendChild(element);
    element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    target = fakeTarget();
    onSelect = vi.fn();
    onActivity = vi.fn();
    controls = new DesktopControls(element, target.target, { isEnabled: () => enabled, onSelect, onActivity });
  });

  afterEach(() => {
    controls.dispose();
    element.remove();
    document.body.innerHTML = "";
  });

  it("pans with right-drag and middle-drag, not with left-drag", () => {
    for (const button of [2, 1]) {
      element.dispatchEvent(pointer("pointerdown", { button, clientX: 10, clientY: 10 }));
      element.dispatchEvent(pointer("pointermove", { clientX: 25, clientY: 4 }));
      element.dispatchEvent(pointer("pointerup", { button, clientX: 25, clientY: 4 }));
    }
    expect(target.calls.filter(([n]) => n === "panByPixels")).toEqual([
      ["panByPixels", 15, -6],
      ["panByPixels", 15, -6],
    ]);
    target.calls.length = 0;
    element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: 10, clientY: 10 }));
    element.dispatchEvent(pointer("pointermove", { clientX: 40, clientY: 40 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, clientX: 40, clientY: 40 }));
    expect(target.calls).toEqual([]);
    expect(onSelect).not.toHaveBeenCalled(); // a left drag is not a click
  });

  it("emits select-at-point for a left click, with NDC coordinates", () => {
    element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: 150, clientY: 25 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, clientX: 150, clientY: 25 }));
    expect(onSelect).toHaveBeenCalledWith(150, 25, [0.5, 0.5]);
  });

  it("ignores touch pointers (handled by the touch layer)", () => {
    element.dispatchEvent(pointer("pointerdown", { button: 0, pointerType: "touch", clientX: 1, clientY: 1 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, pointerType: "touch", clientX: 1, clientY: 1 }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("zooms toward the cursor and swallows the wheel", () => {
    const wheel = new WheelEvent("wheel", { deltaY: -120, clientX: 100, clientY: 50, bubbles: true, cancelable: true });
    element.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    const [name, factor, ndc] = target.calls[0]!;
    expect(name).toBe("zoomBy");
    expect(factor as number).toBeGreaterThan(1);
    expect(ndc).toEqual([0, -0]);
  });

  it("reports a right click that did not drag, and nothing for a right drag, a middle click or a cancelled press", () => {
    controls.dispose();
    const onSecondary = vi.fn();
    controls = new DesktopControls(element, target.target, { isEnabled: () => enabled, onSelect, onSecondary });
    const press = (button: number, to: number) => {
      element.dispatchEvent(pointer("pointerdown", { button, clientX: 10, clientY: 10 }));
      element.dispatchEvent(pointer("pointermove", { clientX: to, clientY: 10 }));
      element.dispatchEvent(pointer("pointerup", { button, clientX: to, clientY: 10 }));
    };
    press(2, 12); // a shaky click is still a click
    expect(onSecondary).toHaveBeenCalledTimes(1);
    press(2, 60);
    press(2, 10 + 30); // drag
    press(1, 10);
    element.dispatchEvent(pointer("pointerdown", { button: 2, clientX: 10, clientY: 10 }));
    element.dispatchEvent(pointer("pointercancel", {}));
    element.dispatchEvent(pointer("pointerup", { button: 2, clientX: 10, clientY: 10 }));
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("treats Control + left click as a right click on a Mac, and as a plain click elsewhere", () => {
    const ctrlClick = (isMac: boolean, to = 10) => {
      controls.dispose();
      const onSecondary = vi.fn();
      const clicked = vi.fn();
      controls = new DesktopControls(element, target.target, { isMac, onSelect: clicked, onSecondary });
      element.dispatchEvent(pointer("pointerdown", { button: 0, ctrlKey: true, clientX: 10, clientY: 10 }));
      element.dispatchEvent(pointer("pointermove", { ctrlKey: true, clientX: to, clientY: 10 }));
      element.dispatchEvent(pointer("pointerup", { button: 0, ctrlKey: true, clientX: to, clientY: 10 }));
      return { secondary: onSecondary.mock.calls.length, select: clicked.mock.calls.length };
    };
    expect(ctrlClick(true)).toEqual({ secondary: 1, select: 0 });
    expect(ctrlClick(true, 60)).toEqual({ secondary: 0, select: 0 }); // a drag pans, like the right button
    expect(target.calls.filter(([n, dx]) => n === "panByPixels" && dx !== 0)).toEqual([["panByPixels", 50, 0]]);
    expect(ctrlClick(false)).toEqual({ secondary: 0, select: 1 });
  });

  it("prevents the context menu so right-drag can pan", () => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("Q/E rotate one step per key press (not on auto-repeat)", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "q", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", repeat: true, bubbles: true }));
    expect(target.calls).toEqual([
      ["rotateSteps", -1],
      ["rotateSteps", 1],
    ]);
  });

  it("pans while WASD/arrows are held, normalising diagonals and scaling by distance", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    expect(controls.isKeyPanning).toBe(true);
    expect(controls.update(0.5)).toBe(true);
    expect(target.calls[0]).toEqual(["panByDirection", 0, 1, 100 * KEY_PAN_SPEED * 0.5]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    target.calls.length = 0;
    controls.update(1);
    const [, right, up] = target.calls[0]!;
    expect(right as number).toBeCloseTo(Math.SQRT1_2, 9);
    expect(up as number).toBeCloseTo(Math.SQRT1_2, 9);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "w", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    expect(controls.update(1)).toBe(false);
  });

  it("ignores keys typed into inputs and keys pressed while a dialog is open", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    expect(target.calls).toEqual([]);
    input.remove();

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "q", bubbles: true }));
    expect(target.calls).toEqual([]);
    expect(controls.isKeyPanning).toBe(false);
    dialog.remove();

    const modal = document.createElement("section");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    expect(target.calls).toEqual([]);
  });

  it("leaves a key alone that a widget already used (arrows in the build bar)", () => {
    const widget = document.createElement("div");
    widget.addEventListener("keydown", (event) => event.preventDefault());
    document.body.appendChild(widget);
    widget.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(controls.isKeyPanning).toBe(false);
  });

  it("ignores shortcuts with modifier keys and stops all input while disabled", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true }));
    expect(target.calls).toEqual([]);
    enabled = false;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -50, bubbles: true, cancelable: true }));
    element.dispatchEvent(pointer("pointerdown", { button: 2, clientX: 1, clientY: 1 }));
    element.dispatchEvent(pointer("pointermove", { clientX: 9, clientY: 9 }));
    expect(target.calls).toEqual([]);
  });

  it("clears held keys on window blur and removes listeners on dispose", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    window.dispatchEvent(new Event("blur"));
    expect(controls.isKeyPanning).toBe(false);
    controls.dispose();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    expect(target.calls).toEqual([]);
  });
});
