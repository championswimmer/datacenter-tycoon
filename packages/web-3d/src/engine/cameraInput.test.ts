import { describe, expect, it, vi } from "vitest";
import { CameraInput } from "./cameraInput.js";
import type { CameraInputTarget } from "./inputEvents.js";

function pointer(type: string, init: Record<string, unknown>): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init }) as unknown as Record<string, unknown>;
  event.pointerId = init.pointerId ?? 1;
  event.pointerType = init.pointerType ?? "mouse";
  return event as unknown as PointerEvent;
}

describe("CameraInput", () => {
  it("surfaces a mouse click and a touch tap as the same select-at-screen-point event", () => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    const target: CameraInputTarget = {
      panByPixels: vi.fn(),
      panByDirection: vi.fn(),
      rotateSteps: vi.fn(),
      zoomBy: vi.fn(),
      getState: () => ({ distance: 1 }),
    };
    const input = new CameraInput(element, target);
    const events: unknown[] = [];
    input.select.subscribe((event) => events.push(event));

    element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: 50, clientY: 50 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, clientX: 50, clientY: 50 }));
    element.dispatchEvent(pointer("pointerdown", { pointerType: "touch", pointerId: 7, clientX: 25, clientY: 75 }));
    element.dispatchEvent(pointer("pointerup", { pointerType: "touch", pointerId: 7, clientX: 25, clientY: 75 }));

    expect(events).toEqual([
      { clientX: 50, clientY: 50, ndcX: 0, ndcY: -0, pointerType: "mouse", clickCount: 1 },
      { clientX: 25, clientY: 75, ndcX: -0.5, ndcY: -0.5, pointerType: "touch", clickCount: 1 },
    ]);
    input.dispose();
    element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: 5, clientY: 5 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, clientX: 5, clientY: 5 }));
    expect(events).toHaveLength(2);
  });

  describe("double-click / double-tap (clickCount 2)", () => {
    function rig() {
      const element = document.createElement("div");
      element.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
      const target: CameraInputTarget = {
        panByPixels: vi.fn(),
        panByDirection: vi.fn(),
        rotateSteps: vi.fn(),
        zoomBy: vi.fn(),
        getState: () => ({ distance: 1 }),
      };
      let time = 0;
      const input = new CameraInput(element, target, { now: () => time });
      const counts: number[] = [];
      input.select.subscribe((event) => counts.push(event.clickCount));
      const click = (x = 50, y = 50) => {
        element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: x, clientY: y }));
        element.dispatchEvent(pointer("pointerup", { button: 0, clientX: x, clientY: y }));
      };
      const tap = (x = 50, y = 50, id = 3) => {
        element.dispatchEvent(pointer("pointerdown", { pointerType: "touch", pointerId: id, clientX: x, clientY: y }));
        element.dispatchEvent(pointer("pointerup", { pointerType: "touch", pointerId: id, clientX: x, clientY: y }));
      };
      return { element, input, counts, click, tap, at: (t: number) => void (time = t) };
    }

    it("a mouse double-click delivers the first click at once as a single, then a clickCount 2", () => {
      const { counts, click, at } = rig();
      at(1000);
      click();
      expect(counts).toEqual([1]); // not delayed waiting for a second click
      at(1200);
      click();
      expect(counts).toEqual([1, 2]);
    });

    it("a touch double-tap works the same, within ~300 ms", () => {
      const { counts, tap, at } = rig();
      at(0);
      tap(30, 30);
      at(250);
      tap(34, 33);
      at(900);
      tap(34, 33);
      expect(counts).toEqual([1, 2, 1]);
    });

    it("clicks too far apart in time or space stay singles", () => {
      const { counts, click, tap, at } = rig();
      at(0);
      click(10, 10);
      at(900);
      click(10, 10);
      at(950);
      click(60, 60);
      at(2000);
      tap(10, 10);
      at(2100);
      tap(80, 10);
      expect(counts).toEqual([1, 1, 1, 1, 1]);
    });

    it("a drag / pinch / wheel between two taps breaks the double", () => {
      const { element, counts, tap, at } = rig();
      at(0);
      tap(50, 50);
      // a one-finger drag (pan) between the taps
      element.dispatchEvent(pointer("pointerdown", { pointerType: "touch", pointerId: 4, clientX: 50, clientY: 50 }));
      element.dispatchEvent(pointer("pointermove", { pointerType: "touch", pointerId: 4, clientX: 90, clientY: 50 }));
      element.dispatchEvent(pointer("pointerup", { pointerType: "touch", pointerId: 4, clientX: 90, clientY: 50 }));
      at(150);
      tap(50, 50);
      expect(counts).toEqual([1, 1]);

      at(1000);
      tap(50, 50);
      element.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, cancelable: true }));
      at(1100);
      tap(50, 50);
      expect(counts).toEqual([1, 1, 1, 1]);
    });

    it("a touch drag that ends where it started never selects, so it cannot be the first or second of a double", () => {
      const { element, counts, tap, at } = rig();
      at(0);
      element.dispatchEvent(pointer("pointerdown", { pointerType: "touch", pointerId: 5, clientX: 50, clientY: 50 }));
      element.dispatchEvent(pointer("pointermove", { pointerType: "touch", pointerId: 5, clientX: 90, clientY: 50 }));
      element.dispatchEvent(pointer("pointermove", { pointerType: "touch", pointerId: 5, clientX: 50, clientY: 50 }));
      element.dispatchEvent(pointer("pointerup", { pointerType: "touch", pointerId: 5, clientX: 50, clientY: 50 }));
      expect(counts).toEqual([]);
      at(100);
      tap(50, 50);
      expect(counts).toEqual([1]);
    });
  });
});
