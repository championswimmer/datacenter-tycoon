// Vitest + Testing Library global setup.
import { vi } from "vitest";
import "@testing-library/react";
// jsdom has no IndexedDB: saves live there (#50), so tests get a spec-complete in-memory one (a fresh factory per test file).
import "fake-indexeddb/auto";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  const originalSetItem = typeof Storage === "undefined" ? null : Storage.prototype.setItem;
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem(this: Storage, key, value) {
      const currentSetItem = typeof Storage === "undefined" ? null : Storage.prototype.setItem;
      if (currentSetItem && currentSetItem !== originalSetItem) {
        currentSetItem.call(this, key, value);
        return;
      }
      values.set(key, String(value));
    },
  };
}

if (typeof window !== "undefined") {
  const storage = window.localStorage ?? memoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
}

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
