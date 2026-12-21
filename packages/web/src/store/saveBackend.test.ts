import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import {
  errorName,
  isQuotaExceededError,
  openFallbackBackend,
  openSaveBackend,
  usableLocalStorage,
  type SaveBackend,
} from "./saveBackend.js";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The behaviour every backend shares. */
function sharedBackendTests(name: string, open: () => Promise<SaveBackend>): void {
  describe(`${name} backend`, () => {
    it("stores, lists by prefix, removes, and read-modify-writes the index in one commit", async () => {
      const backend = await open();
      await backend.commit({ set: [["p:a", "1"], ["p:b", "2"], ["other", "3"]] });
      expect(await backend.get("p:a")).toBe("1");
      expect(await backend.get("missing")).toBeNull();
      expect((await backend.keys("p:")).sort()).toEqual(["p:a", "p:b"]);

      await backend.commit({ remove: ["p:a"], index: { key: "idx", update: (current) => `${current ?? "none"}+1` } });
      await backend.commit({ index: { key: "idx", update: (current) => `${current}+2` } });
      expect(await backend.get("p:a")).toBeNull();
      expect(await backend.get("idx")).toBe("none+1+2");
      backend.close();
    });
  });
}

sharedBackendTests("IndexedDB", async () => {
  const { backend } = await openSaveBackend("idx");
  expect(backend.kind).toBe("indexeddb");
  return backend;
});
sharedBackendTests("localStorage", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const { backend } = await openSaveBackend("idx");
  expect(backend.kind).toBe("localstorage");
  return backend;
});
sharedBackendTests("memory", async () => {
  vi.stubGlobal("indexedDB", undefined);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  const backend = openFallbackBackend();
  expect(backend.kind).toBe("memory");
  return backend;
});

describe("IndexedDB failure handling", () => {
  it("rejects with the updater's error and leaves the transaction's writes undone", async () => {
    const { backend } = await openSaveBackend("idx");
    await expect(backend.commit({
      set: [["k", "v"]],
      index: { key: "idx", update: () => { throw new Error("bad index"); } },
    })).rejects.toThrow("bad index");
    expect(await backend.get("k")).toBeNull();
  });

  it("rejects operations once the connection is closed", async () => {
    const { backend } = await openSaveBackend("idx");
    backend.close();
    await expect(backend.get("k")).rejects.toThrow(/closed/);
  });

  it("closes itself when another tab upgrades the database", async () => {
    const { backend } = await openSaveBackend("idx");
    await new Promise<void>((resolve) => {
      const request = indexedDB.open("datacenter-tycoon", 2);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    await expect(backend.get("k")).rejects.toThrow();
  });

  it("falls back when the open is blocked", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => (request.onblocked as (() => void) | null)?.());
        return request;
      },
    });
    const { backend, indexedDbError } = await openSaveBackend("idx");
    expect(backend.kind).toBe("localstorage");
    expect(String(indexedDbError)).toMatch(/blocked/);
  });

  it("falls back when the open never answers", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("indexedDB", { open: () => ({}) as IDBOpenDBRequest });
    const pending = openSaveBackend("idx");
    await vi.advanceTimersByTimeAsync(5_001);
    const { backend, indexedDbError } = await pending;
    vi.useRealTimers();
    expect(backend.kind).toBe("localstorage");
    expect(String(indexedDbError)).toMatch(/timed out/);
  });

  it("falls back when the probe read fails", async () => {
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const { backend } = await openSaveBackend("idx");
    expect(backend.kind).toBe("localstorage");
  });
});

describe("helpers", () => {
  it("recognises quota errors by name or legacy code", () => {
    expect(isQuotaExceededError(new DOMException("x", "QuotaExceededError"))).toBe(true);
    expect(isQuotaExceededError({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError(new Error("other"))).toBe(false);
    expect(isQuotaExceededError(null)).toBe(false);
    expect(errorName("string")).toBe("");
  });

  it("reports no usable localStorage when access throws", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(usableLocalStorage()).toBeNull();
  });
});
