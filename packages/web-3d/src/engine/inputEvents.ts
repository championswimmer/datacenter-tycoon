/** Small typed emitter and the event types shared by the desktop and touch controls (#92, #93). */

export interface ScreenSelectEvent {
  /** CSS pixels relative to the viewport. */
  clientX: number;
  clientY: number;
  /** Normalised device coordinates inside the canvas: x right, y up, both −1..1. Ready for a raycaster. */
  ndcX: number;
  ndcY: number;
  pointerType: "mouse" | "touch" | "pen";
  /**
   * 1 for a plain click / tap, 2 when it completes a double-click / double-tap (same pointer type, within a short window
   * and a small radius of the previous select, with no camera gesture in between). The first select of a double is still
   * delivered immediately as a `clickCount: 1` event, so a single tap never waits. Whether both hit the same *target* is
   * for the interaction layer to decide.
   */
  clickCount: 1 | 2;
}

export interface Emitter<T> {
  subscribe(listener: (event: T) => void): () => void;
  emit(event: T): void;
  clear(): void;
}

export function createEmitter<T>(): Emitter<T> {
  const listeners = new Set<(event: T) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(event) {
      for (const listener of [...listeners]) listener(event);
    },
    clear() {
      listeners.clear();
    },
  };
}

/** Converts client coordinates to NDC inside `rect` (y flipped so up is positive). */
export function clientToNdc(clientX: number, clientY: number, rect: Pick<DOMRect, "left" | "top" | "width" | "height">): [number, number] {
  const width = rect.width || 1;
  const height = rect.height || 1;
  return [((clientX - rect.left) / width) * 2 - 1, -(((clientY - rect.top) / height) * 2 - 1)];
}

/** The slice of the camera rig the input layers drive. Implemented by `CameraRig`; faked in tests. */
export interface CameraInputTarget {
  panByPixels(dxPx: number, dyPx: number): void;
  panByDirection(right: number, up: number, amount: number): void;
  rotateSteps(steps: number): void;
  zoomBy(factor: number, ndc?: readonly [number, number] | null): void;
  /** Current effective distance, used to scale keyboard panning. */
  getState(): { distance: number };
}
