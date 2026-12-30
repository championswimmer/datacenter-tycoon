// Vitest + Testing Library global setup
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

const canvas2dContextMock = {
  scale: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  fill: vi.fn(),
  closePath: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  arc: vi.fn(),
  createLinearGradient: vi.fn(() => ({
    addColorStop: vi.fn(),
  })),
  setTransform: vi.fn(),
  translate: vi.fn(),
  rect: vi.fn(),
  fillRect: vi.fn(),
  strokeRect: vi.fn(),
  measureText: vi.fn(() => ({
    width: 0,
  })),
} as unknown as CanvasRenderingContext2D;

if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: vi.fn((contextId: string) => (contextId === "2d" ? canvas2dContextMock : null)),
  });
}
