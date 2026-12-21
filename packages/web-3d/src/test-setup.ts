// Vitest + Testing Library global setup.
import { vi } from "vitest";
import "@testing-library/react";
// jsdom has no IndexedDB: saves live there (#50), so tests get a spec-complete in-memory one (a fresh factory per test file).
import "fake-indexeddb/auto";

// jsdom has no canvas 2D context; the shared 2D dialogs draw small charts on <canvas>.
const canvas2dContextMock = new Proxy(
  {},
  { get: () => vi.fn(() => ({ addColorStop: vi.fn(), width: 0 })) },
) as unknown as CanvasRenderingContext2D;

if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: vi.fn((contextId: string) => (contextId === "2d" ? canvas2dContextMock : null)),
  });
}

if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}
