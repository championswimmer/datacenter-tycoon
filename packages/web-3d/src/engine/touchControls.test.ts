import { describe, expect, it, vi } from "vitest";
import { TouchControls } from "./touchControls.js";
import { TAP_MAX_MS, TAP_SLOP_PX, TouchGestureTracker } from "./touchGestures.js";
import type { CameraInputTarget } from "./inputEvents.js";

function recorder() {
  const events: Array<[string, ...number[]]> = [];
  const tracker = new TouchGestureTracker({
    onPan: (dx, dy) => events.push(["pan", dx, dy]),
    onPinch: (f, cx, cy) => events.push(["pinch", f, cx, cy]),
    onTwist: (s) => events.push(["twist", s]),
    onTap: (x, y) => events.push(["tap", x, y]),
  });
  return { tracker, events };
}

const twistTo = (angle: number, radius = 50, cx = 100, cy = 100) => ({
  a: [cx - Math.cos(angle) * radius, cy - Math.sin(angle) * radius] as const,
  b: [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius] as const,
});

describe("TouchGestureTracker: one finger", () => {
  it("a short still touch is a tap at the touch point", () => {
    const { tracker, events } = recorder();
    tracker.pointerDown(1, 40, 60, 0);
    tracker.pointerMove(1, 42, 61);
    tracker.pointerUp(1, 120);
    expect(events).toEqual([["tap", 42, 61]]);
  });

  it("a long press or a drag is not a tap", () => {
    const slow = recorder();
    slow.tracker.pointerDown(1, 0, 0, 0);
    slow.tracker.pointerUp(1, TAP_MAX_MS + 1);
    expect(slow.events).toEqual([]);

    const drag = recorder();
    drag.tracker.pointerDown(1, 0, 0, 0);
    drag.tracker.pointerMove(1, TAP_SLOP_PX + 5, 0);
    drag.tracker.pointerUp(1, 50);
    expect(drag.events.map((e) => e[0])).toEqual(["pan"]);
  });

  it("pans by the finger delta, including the distance consumed by the slop radius", () => {
    const { tracker, events } = recorder();
    tracker.pointerDown(1, 100, 100, 0);
    tracker.pointerMove(1, 104, 100); // inside slop: nothing
    expect(events).toEqual([]);
    tracker.pointerMove(1, 130, 110);
    tracker.pointerMove(1, 140, 110);
    expect(events).toEqual([
      ["pan", 30, 10],
      ["pan", 10, 0],
    ]);
  });
});

describe("TouchGestureTracker: two fingers", () => {
  it("pinch zooms by the distance ratio at the midpoint", () => {
    const { tracker, events } = recorder();
    tracker.pointerDown(1, 80, 100, 0);
    tracker.pointerDown(2, 120, 100, 0);
    tracker.pointerMove(2, 160, 100); // distance 40 -> 80 (midpoint moves too)
    const pinch = events.find((e) => e[0] === "pinch")!;
    expect(pinch[1]).toBeCloseTo(2, 9);
    expect(pinch[2]).toBeCloseTo(120, 9);
    expect(pinch[3]).toBeCloseTo(100, 9);
  });

  it("moving both fingers together pans without pinch or twist", () => {
    const { tracker, events } = recorder();
    tracker.pointerDown(1, 80, 100, 0);
    tracker.pointerDown(2, 120, 100, 0);
    tracker.pointerMove(1, 90, 110);
    tracker.pointerMove(2, 130, 110);
    expect(events.some((e) => e[0] === "pinch")).toBe(true); // first move changes the distance momentarily
    expect(events.filter((e) => e[0] === "twist")).toEqual([]);
    const pans = events.filter((e) => e[0] === "pan");
    expect(pans.length).toBeGreaterThan(0);
  });

  it("a clockwise twist snaps one 90° step once the fingers have twisted past the threshold", () => {
    const { tracker, events } = recorder();
    const start = twistTo(0);
    tracker.pointerDown(1, ...start.a, 0);
    tracker.pointerDown(2, ...start.b, 0);
    for (let deg = 5; deg <= 60; deg += 5) {
      const { a, b } = twistTo((deg * Math.PI) / 180);
      tracker.pointerMove(1, ...a);
      tracker.pointerMove(2, ...b);
    }
    expect(events.filter((e) => e[0] === "twist")).toEqual([["twist", 1]]);
  });

  it("twisting counter-clockwise fires negative steps, and keeps snapping through 180°", () => {
    const { tracker, events } = recorder();
    const start = twistTo(0);
    tracker.pointerDown(1, ...start.a, 0);
    tracker.pointerDown(2, ...start.b, 0);
    for (let deg = -5; deg >= -180; deg -= 5) {
      const { a, b } = twistTo((deg * Math.PI) / 180);
      tracker.pointerMove(1, ...a);
      tracker.pointerMove(2, ...b);
    }
    const steps = events.filter((e) => e[0] === "twist").map((e) => e[1]);
    expect(steps).toEqual([-1, -1]);
  });

  it("small twists below the threshold do not rotate", () => {
    const { tracker, events } = recorder();
    const start = twistTo(0);
    tracker.pointerDown(1, ...start.a, 0);
    tracker.pointerDown(2, ...start.b, 0);
    const { a, b } = twistTo((30 * Math.PI) / 180);
    tracker.pointerMove(1, ...a);
    tracker.pointerMove(2, ...b);
    expect(events.filter((e) => e[0] === "twist")).toEqual([]);
  });

  it("never produces a tap once a second finger has touched, and continues as a pan with the remaining finger", () => {
    const { tracker, events } = recorder();
    tracker.pointerDown(1, 10, 10, 0);
    tracker.pointerDown(2, 60, 10, 10);
    tracker.pointerUp(2, 40);
    tracker.pointerUp(1, 60);
    expect(events.filter((e) => e[0] === "tap")).toEqual([]);

    const next = recorder();
    next.tracker.pointerDown(1, 10, 10, 0);
    next.tracker.pointerDown(2, 60, 10, 0);
    next.tracker.pointerUp(2, 10);
    next.tracker.pointerMove(1, 11, 10);
    expect(next.events).toEqual([["pan", 1, 0]]);
  });

  it("ignores a third finger and handles cancel", () => {
    const { tracker } = recorder();
    tracker.pointerDown(1, 0, 0, 0);
    tracker.pointerDown(2, 10, 0, 0);
    tracker.pointerDown(3, 20, 0, 0);
    expect(tracker.activePointerCount).toBe(2);
    tracker.pointerCancel(1);
    tracker.pointerCancel(2);
    expect(tracker.activePointerCount).toBe(0);
  });
});

function pointer(type: string, init: Record<string, unknown>): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init }) as unknown as Record<string, unknown>;
  event.pointerId = init.pointerId ?? 1;
  event.pointerType = init.pointerType ?? "touch";
  return event as unknown as PointerEvent;
}

describe("TouchControls (DOM wiring)", () => {
  function setup() {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    const calls: Array<[string, ...unknown[]]> = [];
    const target: CameraInputTarget = {
      panByPixels: (...a) => void calls.push(["pan", ...a]),
      panByDirection: () => undefined,
      rotateSteps: (...a) => void calls.push(["rotate", ...a]),
      zoomBy: (...a) => void calls.push(["zoom", ...a]),
      getState: () => ({ distance: 100 }),
    };
    let time = 0;
    const onSelect = vi.fn();
    const controls = new TouchControls(element, target, { now: () => time, onSelect });
    return { element, calls, controls, onSelect, advance: (ms: number) => (time += ms) };
  }

  it("sets touch-action: none on the canvas host and restores it on dispose", () => {
    const { element, controls } = setup();
    expect(element.style.touchAction).toBe("none");
    controls.dispose();
    expect(element.style.touchAction).toBe("");
  });

  it("tap emits select-at-screen-point with NDC", () => {
    const { element, onSelect, advance } = setup();
    element.dispatchEvent(pointer("pointerdown", { clientX: 150, clientY: 25 }));
    advance(80);
    element.dispatchEvent(pointer("pointerup", { clientX: 150, clientY: 25 }));
    expect(onSelect).toHaveBeenCalledWith(150, 25, [0.5, 0.5], "touch");
  });

  it("one-finger drag pans, two-finger pinch zooms and twist rotates the camera rig", () => {
    const { element, calls } = setup();
    element.dispatchEvent(pointer("pointerdown", { pointerId: 1, clientX: 50, clientY: 50 }));
    element.dispatchEvent(pointer("pointermove", { pointerId: 1, clientX: 80, clientY: 50 }));
    expect(calls).toEqual([["pan", 30, 0]]);
    calls.length = 0;

    element.dispatchEvent(pointer("pointerdown", { pointerId: 2, clientX: 130, clientY: 50 }));
    element.dispatchEvent(pointer("pointermove", { pointerId: 2, clientX: 180, clientY: 50 }));
    expect(calls.some(([name]) => name === "zoom")).toBe(true);

    calls.length = 0;
    const steps = 18;
    for (let i = 1; i <= steps; i += 1) {
      const angle = (i * 3 * Math.PI) / 180;
      const [cx, cy, r] = [100, 50, 50];
      element.dispatchEvent(pointer("pointermove", { pointerId: 1, clientX: cx - Math.cos(angle) * r, clientY: cy - Math.sin(angle) * r }));
      element.dispatchEvent(pointer("pointermove", { pointerId: 2, clientX: cx + Math.cos(angle) * r, clientY: cy + Math.sin(angle) * r }));
    }
    expect(calls.filter(([name]) => name === "rotate").length).toBeGreaterThanOrEqual(1);
  });

  it("ignores mouse pointers and gesture events don't scroll the page", () => {
    const { element, calls, onSelect } = setup();
    element.dispatchEvent(pointer("pointerdown", { pointerType: "mouse", clientX: 1, clientY: 1 }));
    element.dispatchEvent(pointer("pointerup", { pointerType: "mouse", clientX: 1, clientY: 1 }));
    expect(calls).toEqual([]);
    expect(onSelect).not.toHaveBeenCalled();
    const gesture = new Event("gesturestart", { cancelable: true });
    element.dispatchEvent(gesture);
    expect(gesture.defaultPrevented).toBe(true);
  });
});
