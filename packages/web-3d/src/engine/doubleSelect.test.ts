import { describe, expect, it } from "vitest";
import { DOUBLE_SELECT_MOUSE, DOUBLE_SELECT_TOUCH, DoubleSelectDetector } from "./doubleSelect.js";

describe("DoubleSelectDetector", () => {
  it("the first select is always a single; a second one inside the window and radius is a double", () => {
    const d = new DoubleSelectDetector();
    expect(d.register(100, 100, 0, "mouse")).toBe(1);
    expect(d.register(102, 101, 200, "mouse")).toBe(2);
  });

  it("a second select after the window is a new single (and starts a new chain)", () => {
    const d = new DoubleSelectDetector();
    d.register(100, 100, 0, "mouse");
    expect(d.register(100, 100, DOUBLE_SELECT_MOUSE.windowMs + 1, "mouse")).toBe(1);
    expect(d.register(100, 100, DOUBLE_SELECT_MOUSE.windowMs + 100, "mouse")).toBe(2);
  });

  it("the touch window is about 300 ms and exactly the limit still counts", () => {
    expect(DOUBLE_SELECT_TOUCH.windowMs).toBe(300);
    const d = new DoubleSelectDetector();
    d.register(10, 10, 1000, "touch");
    expect(d.register(10, 10, 1300, "touch")).toBe(2);
    d.register(10, 10, 5000, "touch");
    expect(d.register(10, 10, 5301, "touch")).toBe(1);
  });

  it("a second select too far from the first is a single; touch tolerates more movement than a mouse", () => {
    const mouse = new DoubleSelectDetector();
    mouse.register(0, 0, 0, "mouse");
    expect(mouse.register(DOUBLE_SELECT_MOUSE.slopPx + 1, 0, 100, "mouse")).toBe(1);

    const touchNear = new DoubleSelectDetector();
    touchNear.register(0, 0, 0, "touch");
    expect(touchNear.register(DOUBLE_SELECT_TOUCH.slopPx - 2, 0, 100, "touch")).toBe(2);
    const touchFar = new DoubleSelectDetector();
    touchFar.register(0, 0, 0, "touch");
    expect(touchFar.register(DOUBLE_SELECT_TOUCH.slopPx + 2, 0, 100, "touch")).toBe(1);
  });

  it("different pointer types never pair up", () => {
    const d = new DoubleSelectDetector();
    d.register(0, 0, 0, "mouse");
    expect(d.register(0, 0, 50, "touch")).toBe(1);
  });

  it("reset (a drag / pinch / wheel happened in between) breaks the chain", () => {
    const d = new DoubleSelectDetector();
    d.register(0, 0, 0, "touch");
    d.reset();
    expect(d.register(0, 0, 100, "touch")).toBe(1);
  });

  it("a triple does not fire twice: after a double the chain restarts", () => {
    const d = new DoubleSelectDetector();
    expect([d.register(0, 0, 0, "mouse"), d.register(0, 0, 100, "mouse"), d.register(0, 0, 200, "mouse"), d.register(0, 0, 300, "mouse")]).toEqual([1, 2, 1, 2]);
  });

  it("a clock that goes backwards never counts as a double", () => {
    const d = new DoubleSelectDetector();
    d.register(0, 0, 1000, "mouse");
    expect(d.register(0, 0, 500, "mouse")).toBe(1);
  });
});
