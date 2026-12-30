/**
 * Storage-layer behaviour of #50: migration from localStorage, the localStorage fallback, the autosave write queue and
 * multi-tab conflict detection. Round-trips and the autosave/session API are in `persist.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { newGame, reduce, serialize } from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";
import {
  attachAutosave,
  clearAllSaves,
  clearSave,
  createLoadedSession,
  estimateStorage,
  flushSaves,
  subscribeSaveIndex,
  suspendSaves,
  getLatestSaveInfo,
  getSaveIndex,
  getSaveKey,
  initPersistence,
  loadSave,
  resetPersistenceForTests,
  SAVE_INDEX_KEY,
  writeSave,
  writeSaveDataAndVerify,
} from "./persist.js";
import type { SaveInfo } from "./persist.js";
import { createGameStore } from "./gameStore.js";
import {
  CONFLICT_NOTICE_MS,
  getStorageBackendKind,
  getStorageNotice,
  getStorageNoticeKind,
  raiseStorageNotice,
  resetStorageStatusForTests,
  STORAGE_NOTICE_MESSAGES,
} from "./storageStatus.js";
import { migrateLocalStorageSaves, SAVE_PREFIX } from "./saveMigration.js";
import type { SaveBackend } from "./saveBackend.js";

function info(state: GameState, updatedAt: number): SaveInfo {
  return {
    gameId: state.gameId,
    tick: state.tick,
    cash: state.player.cash,
    playerName: state.player.name,
    updatedAt,
  };
}

/** What the pre-#50 client left in localStorage: the bare `serialize()` payload per game plus the index. */
function seedLocalStorage(states: Array<{ state: GameState; updatedAt: number }>): void {
  for (const { state } of states) localStorage.setItem(getSaveKey(state.gameId), serialize(state));
  localStorage.setItem(
    SAVE_INDEX_KEY,
    JSON.stringify(states.map(({ state, updatedAt }) => info(state, updatedAt))),
  );
}

async function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("datacenter-tycoon", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction("kv", "readonly").objectStore("kv").get(key);
      request.onsuccess = () => resolve((request.result as string | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function idbKeys(): Promise<string[]> {
  const db = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction("kv", "readonly").objectStore("kv").getAllKeys();
      request.onsuccess = () => resolve(request.result as string[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  await resetPersistenceForTests();
  resetStorageStatusForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── migration ────────────────────────────────────────────────────────────────

describe("localStorage → IndexedDB migration", () => {
  it("moves every save-v1 save and the index, verified, then deletes the localStorage copies", async () => {
    const a = reduce(newGame(1), { type: "Tick" });
    const b = reduce(newGame(2), { type: "Tick" });
    seedLocalStorage([{ state: a, updatedAt: 1_000 }, { state: b, updatedAt: 2_000 }]);
    localStorage.setItem("datacenter-tycoon:player-identity-v1", "{\"keep\":true}");

    await initPersistence();

    expect(await idbGet(getSaveKey(a.gameId))).toBe(serialize(a));
    expect(await idbGet(getSaveKey(b.gameId))).toBe(serialize(b));
    expect(getSaveIndex().map((entry) => entry.gameId)).toEqual([b.gameId, a.gameId]);
    expect(localStorage.getItem(getSaveKey(a.gameId))).toBeNull();
    expect(localStorage.getItem(getSaveKey(b.gameId))).toBeNull();
    expect(localStorage.getItem(SAVE_INDEX_KEY)).toBeNull();
    // Small preferences stay in localStorage.
    expect(localStorage.getItem("datacenter-tycoon:player-identity-v1")).toBe("{\"keep\":true}");
    // And the migrated game loads like any other.
    expect((await loadSave(a.gameId))?.gameId).toBe(a.gameId);
  });

  it("is idempotent: a second run changes nothing", async () => {
    const a = newGame(3);
    seedLocalStorage([{ state: a, updatedAt: 5_000 }]);
    await initPersistence();
    const indexAfterFirst = await idbGet(SAVE_INDEX_KEY);

    await resetPersistenceForTests();
    await initPersistence();

    expect(await idbGet(SAVE_INDEX_KEY)).toBe(indexAfterFirst);
    expect(await idbKeys()).toEqual([SAVE_INDEX_KEY, getSaveKey(a.gameId)].sort());
  });

  it("recovers when the tab closed midway: localStorage copies survive and the next load finishes", async () => {
    const a = newGame(4);
    const b = newGame(5);
    const c = newGame(6);
    seedLocalStorage([
      { state: a, updatedAt: 1_000 },
      { state: b, updatedAt: 2_000 },
      { state: c, updatedAt: 3_000 },
    ]);

    // "Tab closed" while copying the second save: the second write to the object store fails.
    let puts = 0;
    const realPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      puts += 1;
      if (puts === 2) throw new DOMException("interrupted", "AbortError");
      return realPut.apply(this, args as Parameters<typeof realPut>);
    });
    await initPersistence();
    vi.mocked(IDBObjectStore.prototype.put).mockRestore();

    // Nothing was deleted from localStorage, and the first copy is already in IndexedDB.
    expect(localStorage.getItem(getSaveKey(a.gameId))).toBe(serialize(a));
    expect(localStorage.getItem(getSaveKey(b.gameId))).toBe(serialize(b));
    expect(localStorage.getItem(getSaveKey(c.gameId))).toBe(serialize(c));
    expect(localStorage.getItem(SAVE_INDEX_KEY)).not.toBeNull();
    expect(await idbGet(getSaveKey(a.gameId))).toBe(serialize(a));

    await resetPersistenceForTests();
    await initPersistence();

    for (const state of [a, b, c]) {
      expect(await idbGet(getSaveKey(state.gameId))).toBe(serialize(state));
      expect(localStorage.getItem(getSaveKey(state.gameId))).toBeNull();
    }
    expect(getSaveIndex().map((entry) => entry.gameId)).toEqual([c.gameId, b.gameId, a.gameId]);
    expect(localStorage.getItem(SAVE_INDEX_KEY)).toBeNull();
  });

  it("keeps the localStorage copy when the read-back does not match", async () => {
    const a = newGame(7);
    seedLocalStorage([{ state: a, updatedAt: 1_000 }]);
    const stored = new Map<string, string>();
    const lying: SaveBackend = {
      kind: "indexeddb",
      get: async (key) => (key.startsWith(SAVE_PREFIX) ? "corrupted on the way" : stored.get(key) ?? null),
      keys: async () => [],
      commit: async (batch) => {
        for (const [key, value] of batch.set ?? []) stored.set(key, value);
        if (batch.index) stored.set(batch.index.key, batch.index.update(stored.get(batch.index.key) ?? null));
      },
      close: () => undefined,
    };

    const result = await migrateLocalStorageSaves({
      backend: lying,
      storage: localStorage,
      saveKeyFor: getSaveKey,
      parseIndex: (raw) => (raw ? (JSON.parse(raw) as SaveInfo[]) : []),
      describeSave: () => null,
    });

    expect(result).toEqual({ migrated: 0, skipped: 1 });
    expect(localStorage.getItem(getSaveKey(a.gameId))).toBe(serialize(a));
    expect(localStorage.getItem(SAVE_INDEX_KEY)).not.toBeNull();
  });

  it("does not overwrite a newer save already in IndexedDB with an older localStorage copy", async () => {
    const old = newGame(8);
    const newer = reduce(old, { type: "Tick" });
    seedLocalStorage([{ state: old, updatedAt: 1_000 }]);
    // IndexedDB already holds a later save of the same game (written after an earlier partial migration).
    writeSave(newer);
    await flushSaves();
    await resetPersistenceForTests();
    // The index entry of that write is "now", i.e. newer than 1_000.

    await initPersistence();

    expect((await loadSave(old.gameId))?.tick).toBe(1);
    expect(localStorage.getItem(getSaveKey(old.gameId))).toBeNull();
  });

  it("migrates a save that is not in the old index (orphan) and the pre-index single-slot key", async () => {
    const orphan = newGame(9);
    const legacy = newGame(10);
    localStorage.setItem(getSaveKey(orphan.gameId), serialize(orphan));
    localStorage.setItem(SAVE_PREFIX, serialize(legacy));

    await initPersistence();

    expect(getSaveIndex().map((entry) => entry.gameId).sort()).toEqual([orphan.gameId, legacy.gameId].sort());
    expect((await loadSave(legacy.gameId))?.gameId).toBe(legacy.gameId);
    expect(localStorage.getItem(SAVE_PREFIX)).toBeNull();
    expect(localStorage.getItem(getSaveKey(orphan.gameId))).toBeNull();
  });

  it("leaves an unreadable save in localStorage untouched", async () => {
    localStorage.setItem(getSaveKey("broken"), "{not json");

    await initPersistence();

    expect(localStorage.getItem(getSaveKey("broken"))).toBe("{not json");
    expect(getSaveIndex()).toEqual([]);
  });

  it("does nothing when there is nothing to migrate", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    await initPersistence();
    expect(setItem).not.toHaveBeenCalledWith(SAVE_INDEX_KEY, expect.anything());
    expect(getSaveIndex()).toEqual([]);
  });
});

// ── fallback ─────────────────────────────────────────────────────────────────

describe("localStorage fallback", () => {
  it("falls back when IndexedDB does not exist, and saves still round-trip", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const state = reduce(newGame(11), { type: "Tick" });

    writeSave(state);
    await flushSaves();

    expect(getStorageBackendKind()).toBe("localstorage");
    expect(localStorage.getItem(getSaveKey(state.gameId))).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(SAVE_INDEX_KEY)!)[0].gameId).toBe(state.gameId);
    expect(getStorageNotice()).toBeNull();

    await resetPersistenceForTests();
    expect((await loadSave(state.gameId))?.tick).toBe(1);
  });

  it("falls back when opening IndexedDB throws (e.g. Safari private mode)", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new DOMException("denied", "SecurityError");
      },
    });
    const state = newGame(12);

    writeSave(state);
    await flushSaves();

    expect(getStorageBackendKind()).toBe("localstorage");
    expect(localStorage.getItem(getSaveKey(state.gameId))).not.toBeNull();
    expect(getStorageNotice()).toBeNull();
  });

  it("falls back when opening IndexedDB errors asynchronously", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request = { error: new DOMException("denied", "UnknownError") } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => (request.onerror as ((event: Event) => void) | null)?.(new Event("error")));
        return request;
      },
    });

    await initPersistence();

    expect(getStorageBackendKind()).toBe("localstorage");
  });

  it("moves to localStorage when IndexedDB fails mid-session, without losing the write", async () => {
    await initPersistence();
    expect(getStorageBackendKind()).toBe("indexeddb");
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new DOMException("connection is closing", "InvalidStateError");
    });
    const state = newGame(13);

    writeSave(state);
    await flushSaves();

    expect(getStorageBackendKind()).toBe("localstorage");
    expect(localStorage.getItem(getSaveKey(state.gameId))).not.toBeNull();
    expect(getStorageNotice()).toBeNull();
  });

  it("keeps playing in memory and shows a non-blocking notice when nothing can persist", async () => {
    vi.stubGlobal("indexedDB", undefined);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const state = newGame(14);

    writeSave(state);
    await flushSaves();

    expect(getStorageBackendKind()).toBe("memory");
    expect(getStorageNoticeKind()).toBe("unavailable");
    expect(getStorageNotice()).toBe(STORAGE_NOTICE_MESSAGES.unavailable);
    // The session itself is unaffected: it can still be re-read within this page.
    expect((await loadSave(state.gameId))?.gameId).toBe(state.gameId);
  });

  it("shows a quota notice when the browser refuses the write, and clears it after a good write", async () => {
    await initPersistence();
    const realPut = IDBObjectStore.prototype.put;
    const putSpy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const state = newGame(15);

    writeSave(state);
    await flushSaves();
    expect(getStorageNoticeKind()).toBe("quota");
    expect(getStorageBackendKind()).toBe("indexeddb");

    putSpy.mockImplementation(function (this: IDBObjectStore, ...args) {
      return realPut.apply(this, args as Parameters<typeof realPut>);
    });
    writeSave(reduce(state, { type: "Tick" }));
    await flushSaves();
    expect(getStorageNotice()).toBeNull();
    expect((await loadSave(state.gameId))?.tick).toBe(1);
  });
});

// ── write queue ──────────────────────────────────────────────────────────────

describe("autosave write queue", () => {
  it("serializes writes (never two transactions at once) and coalesces to the newest snapshot per game", async () => {
    await initPersistence();
    let inFlight = 0;
    let maxInFlight = 0;
    let writeTransactions = 0;
    const realTransaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase["transaction"]>) {
      const tx = realTransaction.apply(this, args);
      if (args[1] === "readwrite") {
        writeTransactions += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const done = () => {
          inFlight -= 1;
        };
        tx.addEventListener("complete", done);
        tx.addEventListener("abort", done);
      }
      return tx;
    });

    let state = newGame(16);
    for (let i = 0; i < 25; i += 1) {
      state = reduce(state, { type: "Tick" });
      writeSave(state);
    }
    await flushSaves();

    expect(maxInFlight).toBe(1);
    // The first write goes out at once; everything queued behind it collapses into one more.
    expect(writeTransactions).toBeLessThanOrEqual(2);
    expect((await loadSave(state.gameId))?.tick).toBe(25);
  });

  it("keeps different games independent in the queue", async () => {
    const a = reduce(newGame(17), { type: "Tick" });
    const b = reduce(reduce(newGame(18), { type: "Tick" }), { type: "Tick" });

    writeSave(a);
    writeSave(b);
    writeSave(reduce(a, { type: "Tick" }));
    await flushSaves();

    expect((await loadSave(a.gameId))?.tick).toBe(2);
    expect((await loadSave(b.gameId))?.tick).toBe(2);
    expect(getSaveIndex()).toHaveLength(2);
  });

  it("shows a just-queued save in the index before the write lands", () => {
    const state = newGame(19);
    writeSave(state);
    expect(getLatestSaveInfo()?.gameId).toBe(state.gameId);
  });

  it("reads a save back only after the previous session's last queued write is on disk", async () => {
    const state = newGame(20);
    const store = createGameStore(state);
    const stop = attachAutosave(store);
    store.dispatch({ type: "SetSpeed", speed: 3 });
    stop();

    const session = await createLoadedSession(state.gameId);

    expect(session?.store.getState().game.speed).toBe(3);
  });
});

// ── multi-tab ────────────────────────────────────────────────────────────────

describe("multi-tab safety", () => {
  /** A second "tab": a fresh copy of the persistence modules over the same IndexedDB and BroadcastChannel. */
  async function openSecondTab() {
    vi.resetModules();
    const persist = await import("./persist.js");
    const status = await import("./storageStatus.js");
    return { persist, status };
  }

  it("warns when another tab saved the same game since this tab last saw it, and the later write wins", async () => {
    const state = newGame(21);
    writeSave(state);
    await flushSaves();
    await loadSave(state.gameId); // tab A is running the game at revision 1

    const tabB = await openSecondTab();
    const loadedByB = await tabB.persist.loadSave(state.gameId);
    expect(loadedByB).not.toBeNull();
    tabB.persist.writeSave(reduce(loadedByB!, { type: "Tick" }));
    await tabB.persist.flushSaves();
    expect(tabB.status.getStorageNotice()).toBeNull(); // B's own write is not a conflict
    await tabB.persist.resetPersistenceForTests();

    // Tab A saves on top of B's newer revision.
    const aAfter = reduce(reduce(state, { type: "Tick" }), { type: "Tick" });
    writeSave(aAfter);
    await flushSaves();

    expect(getStorageNoticeKind()).toBe("conflict");
    expect(getStorageNotice()).toBe(STORAGE_NOTICE_MESSAGES.conflict);
    // Last writer wins.
    expect((await loadSave(state.gameId))?.tick).toBe(2);
  });

  it("does not warn when a single tab saves repeatedly", async () => {
    const state = newGame(22);
    await loadSave(state.gameId);
    writeSave(state);
    await flushSaves();
    writeSave(reduce(state, { type: "Tick" }));
    await flushSaves();
    writeSave(reduce(reduce(state, { type: "Tick" }), { type: "Tick" }));
    await flushSaves();

    expect(getStorageNotice()).toBeNull();
  });

  it("is told about another tab's save straight away over BroadcastChannel, for the game it is running", async () => {
    const state = newGame(23);
    writeSave(state);
    await flushSaves();
    await initPersistence();
    const store = createGameStore(state);
    const stop = attachAutosave(store); // tab A is running this game

    const tabB = await openSecondTab();
    tabB.persist.writeSave(reduce(state, { type: "Tick" }));
    await tabB.persist.flushSaves();

    await vi.waitFor(() => expect(getStorageNoticeKind()).toBe("conflict"));
    stop();
    await tabB.persist.resetPersistenceForTests();
  });

  it("does not warn for a game this tab is not running, but still refreshes the save index", async () => {
    await initPersistence();
    const tabB = await openSecondTab();
    const other = newGame(24);
    tabB.persist.writeSave(other);
    await tabB.persist.flushSaves();

    await vi.waitFor(() => expect(getLatestSaveInfo()?.gameId).toBe(other.gameId));
    expect(getStorageNotice()).toBeNull();
    await tabB.persist.resetPersistenceForTests();
  });

  it("two tabs saving different games never drop each other's index entries", async () => {
    const a = newGame(25);
    const b = newGame(26);
    const tabB = await openSecondTab();

    // Interleaved: each tab's in-memory index is stale, the stored index is read inside the write.
    writeSave(a);
    tabB.persist.writeSave(b);
    await Promise.all([flushSaves(), tabB.persist.flushSaves()]);

    const stored = JSON.parse((await idbGet(SAVE_INDEX_KEY))!) as SaveInfo[];
    expect(stored.map((entry) => entry.gameId).sort()).toEqual([a.gameId, b.gameId].sort());
    await tabB.persist.resetPersistenceForTests();
  });

  it("expires the conflict warning so a later conflict can raise it again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    raiseStorageNotice("conflict");
    expect(getStorageNoticeKind()).toBe("conflict");
    vi.advanceTimersByTime(CONFLICT_NOTICE_MS);
    expect(getStorageNotice()).toBeNull();
  });
});

// ── edge paths ───────────────────────────────────────────────────────────────

describe("storage edge cases", () => {
  it("proves an exact snapshot can be read back after the write queue drains", async () => {
    const state = newGame(31, { playerName: "Durable Handoff" });
    expect(await writeSaveDataAndVerify({ state, verification: null })).toBe(true);
    expect((await loadSave(state.gameId))?.gameId).toBe(state.gameId);
  });

  it("reports storage usage when the browser can estimate it, and null when it cannot", async () => {
    vi.stubGlobal("navigator", { storage: { estimate: async () => ({ usage: 10, quota: 100 }) } });
    expect(await estimateStorage()).toEqual({ usage: 10, quota: 100 });
    vi.stubGlobal("navigator", { storage: { estimate: async () => ({}) } });
    expect(await estimateStorage()).toBeNull();
    vi.stubGlobal("navigator", { storage: { estimate: async () => { throw new Error("no"); } } });
    expect(await estimateStorage()).toBeNull();
  });

  it("ignores a corrupt or non-array stored index", async () => {
    await initPersistence();
    localStorage.clear();
    await resetPersistenceForTests();
    vi.stubGlobal("indexedDB", undefined);
    localStorage.setItem(SAVE_INDEX_KEY, "{not json");
    await initPersistence();
    expect(getSaveIndex()).toEqual([]);
    await resetPersistenceForTests();
    localStorage.setItem(SAVE_INDEX_KEY, JSON.stringify({ not: "an array" }));
    await initPersistence();
    expect(getSaveIndex()).toEqual([]);
  });

  it("notifies index subscribers when a save is queued, and stops after unsubscribe", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSaveIndex(listener);
    writeSave(newGame(30));
    await flushSaves();
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    unsubscribe();
    writeSave(newGame(31));
    await flushSaves();
    expect(listener).not.toHaveBeenCalled();
  });

  it("stops writing after suspendSaves (a reset is about to reload the page)", async () => {
    await initPersistence();
    suspendSaves();
    const state = newGame(32);
    writeSave(state);
    await flushSaves();
    expect(await loadSave(state.gameId)).toBeNull();
  });

  it("reports unavailable when the fallback write fails too", async () => {
    await initPersistence();
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new DOMException("closing", "InvalidStateError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    // The localStorage fallback opens (probe fails → memory), so the write lands in memory with a notice.
    writeSave(newGame(33));
    await flushSaves();
    expect(getStorageNoticeKind()).toBe("unavailable");
  });

  it("raises a quota notice when the localStorage fallback is full", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await initPersistence();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    writeSave(newGame(34));
    await flushSaves();
    expect(getStorageNoticeKind()).toBe("quota");
  });

  it("reports a handoff write as unverified when the fallback backend hits quota", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await initPersistence();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    expect(await writeSaveDataAndVerify({ state: newGame(36), verification: null })).toBe(false);
  });

  it("survives a clearSave / clearAllSaves that the store rejects", async () => {
    const state = newGame(35);
    writeSave(state);
    await flushSaves();
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new DOMException("closing", "InvalidStateError");
    });
    await expect(clearSave(state.gameId)).resolves.toBeUndefined();
    await expect(clearAllSaves()).resolves.toBeUndefined();
  });

  it("keeps working when BroadcastChannel is missing or throws on send", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    writeSave(newGame(36));
    await flushSaves();
    expect(getSaveIndex()).toHaveLength(1);

    await resetPersistenceForTests();
    vi.stubGlobal("BroadcastChannel", class {
      onmessage: unknown = null;
      postMessage(): void {
        throw new Error("closed");
      }
      close(): void {}
    });
    writeSave(newGame(37));
    await flushSaves();
    expect(getSaveIndex()).toHaveLength(2);

    await resetPersistenceForTests();
    vi.stubGlobal("BroadcastChannel", class {
      constructor() {
        throw new Error("blocked");
      }
    });
    writeSave(newGame(38));
    await flushSaves();
    expect(getSaveIndex()).toHaveLength(3);
  });

  it("logs and returns null when a state cannot be serialized", () => {
    const circular = newGame(39) as unknown as Record<string, unknown>;
    circular.self = circular;
    expect(writeSave(circular as never)).toBeNull();
  });

  it("keeps the previous tick save when a non-tick action cancels the pending debounce", async () => {
    await initPersistence();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const state = newGame(40);
    const store = createGameStore(state);
    attachAutosave(store, 1, 60_000);
    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "SetSpeed", speed: 2 });
    await flushSaves();
    expect((await loadSave(state.gameId))?.game.speed).toBe(2);
    expect((await loadSave(state.gameId))?.tick).toBe(1);
  });

  it("falls back to the pre-index single-slot key when nothing is indexed", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const legacy = newGame(41);
    // Only reachable with the localStorage backend: a bare key that no index lists.
    localStorage.setItem(SAVE_PREFIX, serialize(legacy));
    const session = await createLoadedSession();
    expect(session?.store.getState().gameId).toBe(legacy.gameId);
    session?.stopAutosave();
  });
});
