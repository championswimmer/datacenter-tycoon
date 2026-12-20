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
      { clientX: 50, clientY: 50, ndcX: 0, ndcY: -0, pointerType: "mouse" },
      { clientX: 25, clientY: 75, ndcX: -0.5, ndcY: -0.5, pointerType: "touch" },
    ]);
    input.dispose();
    element.dispatchEvent(pointer("pointerdown", { button: 0, clientX: 5, clientY: 5 }));
    element.dispatchEvent(pointer("pointerup", { button: 0, clientX: 5, clientY: 5 }));
    expect(events).toHaveLength(2);
  });
});
