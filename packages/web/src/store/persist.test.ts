import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { newGame, reduce } from "@datacenter-tycoon/game-logic";
import {
  loadSave,
  writeSave,
  clearSave,
  clearAllSaves,
  attachAutosave,
  bootstrapStore,
  flushSaves,
  initPersistence,
  AUTOSAVE_EVERY_TICKS,
  AUTOSAVE_TICK_DEBOUNCE_MS,
  SAVE_INDEX_WARN_BYTES,
  SAVE_PAYLOAD_WARN_BYTES,
  createFreshSession,
  createLoadedSession,
  getLastSaveAudit,
  getLatestSaveInfo,
  getSaveIndex,
  getSaveKey,
  hasAnySaves,
  inspectSaveStorage,
  isPersistenceReady,
  isSaveOutdated,
  resetPersistenceForTests,
  SAVE_INDEX_KEY,
} from "./persist.js";
import {
  createInitialVerifiedRunState,
  DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA,
} from "../online/verified-run.js";
import { createGameStore } from "./gameStore.js";
import { getStorageBackendKind, resetStorageStatusForTests } from "./storageStatus.js";

/** Reads a raw value straight out of IndexedDB, bypassing persist.ts. */
async function rawIdbGet(key: string): Promise<string | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("datacenter-tycoon", 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const request = db.transaction("kv", "readonly").objectStore("kv").get(key);
      request.onsuccess = () => resolve((request.result as string | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

const TEST_KEY = "test:save";

beforeEach(async () => {
  await resetPersistenceForTests();
  resetStorageStatusForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── initPersistence ───────────────────────────────────────────────────────────

describe("initPersistence", () => {
  it("opens IndexedDB as the primary store and reports ready", async () => {
    expect(isPersistenceReady()).toBe(false);
    await initPersistence();
    expect(isPersistenceReady()).toBe(true);
    expect(getStorageBackendKind()).toBe("indexeddb");
  });

  it("is idempotent", async () => {
    await Promise.all([initPersistence(), initPersistence()]);
    await initPersistence();
    expect(getSaveIndex()).toEqual([]);
  });
});

// ── loadSave ──────────────────────────────────────────────────────────────────

describe("loadSave", () => {
  it("returns null when nothing is stored", async () => {
    expect(await loadSave(TEST_KEY)).toBeNull();
  });

  it("round-trips a GameState through IndexedDB across a reload", async () => {
    const state = newGame(99);
    writeSave(state);
    await flushSaves();

    // A reload: every module-level handle is gone, only IndexedDB remains.
    await resetPersistenceForTests();
    expect(localStorage.getItem(getSaveKey(state.gameId))).toBeNull();

    const loaded = await loadSave(state.gameId);
    expect(loaded).not.toBeNull();
    expect(loaded!.seed).toBe(state.seed);
    expect(loaded!.tick).toBe(state.tick);
    expect(loaded!.player.cash).toBe(state.player.cash);
    expect(getLatestSaveInfo()?.gameId).toBe(state.gameId);
  });

  it("returns null and logs a warning on corrupt JSON", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const state = newGame(3);
    writeSave(state);
    await flushSaves();
    // Corrupt the stored payload behind persist.ts's back.
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("datacenter-tycoon", 1);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put("not-valid-json{{{", getSaveKey(state.gameId));
      tx.oncomplete = () => resolve();
    });
    db.close();

    expect(await loadSave(state.gameId)).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe("isSaveOutdated", () => {
  it("is true only for a stored save of another version", async () => {
    const state = newGame(3);
    writeSave(state);
    await flushSaves();
    expect(await isSaveOutdated(state.gameId)).toBe(false);
    expect(await isSaveOutdated("never-saved")).toBe(false);

    // What an earlier build left behind.
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("datacenter-tycoon", 1);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(JSON.stringify({ appSaveVersion: 1, save: { saveVersion: 15, state: {} } }), getSaveKey(state.gameId));
      tx.oncomplete = () => resolve();
    });
    db.close();

    expect(await isSaveOutdated(state.gameId)).toBe(true);

    // An unreadable save is not "outdated": loading it reports its own failure.
    const reopened = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("datacenter-tycoon", 1);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve) => {
      const tx = reopened.transaction("kv", "readwrite");
      tx.objectStore("kv").put("not-json{", getSaveKey(state.gameId));
      tx.oncomplete = () => resolve();
    });
    reopened.close();
    expect(await isSaveOutdated(state.gameId)).toBe(false);
  });
});

// ── writeSave ─────────────────────────────────────────────────────────────────

describe("writeSave", () => {
  it("queues the write to IndexedDB and records save-audit bytes", async () => {
    const state = newGame(7);
    const audit = writeSave(state);
    expect(audit?.payloadBytes).toBeGreaterThan(0);
    expect(audit?.indexBytes).toBeGreaterThan(0);
    expect(getLastSaveAudit()).toEqual(audit);

    await flushSaves();
    expect(await rawIdbGet(getSaveKey(state.gameId))).toContain("\"appSaveVersion\":1");
    expect(JSON.parse((await rawIdbGet(SAVE_INDEX_KEY))!)[0].gameId).toBe(state.gameId);
    // Nothing goes to localStorage any more.
    expect(localStorage.getItem(getSaveKey(state.gameId))).toBeNull();
    expect(localStorage.getItem(SAVE_INDEX_KEY)).toBeNull();
  });

  it("can inspect save storage without writing", () => {
    const state = newGame(13);
    const audit = inspectSaveStorage(state);

    expect(audit.payloadBytes).toBeGreaterThan(0);
    expect(audit.indexBytes).toBeGreaterThan(0);
    expect(audit.totalBytes).toBe(audit.payloadBytes + audit.indexBytes);
  });

  it("warns when payload/index size exceeds configured thresholds", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    writeSave(newGame(5), {
      payloadWarnBytes: SAVE_PAYLOAD_WARN_BYTES - SAVE_PAYLOAD_WARN_BYTES + 1,
      indexWarnBytes: SAVE_INDEX_WARN_BYTES - SAVE_INDEX_WARN_BYTES + 1,
    });
    await flushSaves();

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Large save snapshot"));
  });
});

// ── clearSave ─────────────────────────────────────────────────────────────────

describe("clearSave", () => {
  it("removes the save and its index entry", async () => {
    const state = newGame(1);
    writeSave(state);
    await clearSave(state.gameId);
    expect(await loadSave(state.gameId)).toBeNull();
    expect(getSaveIndex()).toEqual([]);
    expect(await rawIdbGet(getSaveKey(state.gameId))).toBeNull();
  });
});

describe("clearAllSaves", () => {
  it("wipes all saves and the index", async () => {
    const s1 = newGame(1);
    const s2 = newGame(2);
    writeSave(s1);
    writeSave(s2);
    await flushSaves();

    expect(await loadSave(s1.gameId)).not.toBeNull();
    expect(await loadSave(s2.gameId)).not.toBeNull();

    await clearAllSaves();

    expect(await loadSave(s1.gameId)).toBeNull();
    expect(await loadSave(s2.gameId)).toBeNull();
    expect(await rawIdbGet(SAVE_INDEX_KEY)).toBeNull();
    expect(hasAnySaves()).toBe(false);
  });

  it("also removes localStorage leftovers an interrupted migration did not finish, so they cannot come back", async () => {
    localStorage.setItem(getSaveKey("old"), "{}");
    localStorage.setItem(SAVE_INDEX_KEY, "[]");
    localStorage.setItem("datacenter-tycoon:player-identity-v1", "{}");

    await clearAllSaves();

    expect(localStorage.getItem(getSaveKey("old"))).toBeNull();
    expect(localStorage.getItem(SAVE_INDEX_KEY)).toBeNull();
    // Preferences are not saves.
    expect(localStorage.getItem("datacenter-tycoon:player-identity-v1")).toBe("{}");
  });
});

describe("save index helpers", () => {
  it("reports when saves exist and returns the latest save info", async () => {
    const older = reduce(newGame(1), { type: "Tick" });
    const latest = reduce(newGame(2), { type: "Tick" });

    writeSave(older);
    writeSave(latest);
    await flushSaves();

    expect(hasAnySaves()).toBe(true);
    expect(getLatestSaveInfo()?.gameId).toBe(latest.gameId);
    expect(getSaveIndex().map((info) => info.gameId)).toEqual([latest.gameId, older.gameId]);
  });

  it("serves the index from memory once initialised (no storage reads)", async () => {
    const state = newGame(3);
    writeSave(state);
    await flushSaves();
    const getSpy = vi.spyOn(IDBObjectStore.prototype, "get");

    expect(getSaveIndex()).toHaveLength(1);
    expect(getLatestSaveInfo()?.gameId).toBe(state.gameId);
    expect(getSpy).not.toHaveBeenCalled();
  });

  it("returns false/null when no saves exist", async () => {
    await initPersistence();
    expect(hasAnySaves()).toBe(false);
    expect(getLatestSaveInfo()).toBeNull();
  });
});

// ── attachAutosave ────────────────────────────────────────────────────────────

describe("attachAutosave", () => {
  it("saves immediately on a non-Tick dispatch", async () => {
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store);
    // Trigger something non-tick
    const firstRegionId = state.map.regions[0]!.id;
    store.dispatch({ type: "BuildDatacenter", specId: "garage" as any, dcId: "dc1" as any, regionId: firstRegionId });
    await flushSaves();
    expect(await loadSave(state.gameId)).not.toBeNull();
  });

  it("debounces tick autosaves until the threshold and timer elapse", async () => {
    await initPersistence();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, AUTOSAVE_EVERY_TICKS, AUTOSAVE_TICK_DEBOUNCE_MS);

    for (let i = 0; i < AUTOSAVE_EVERY_TICKS - 1; i++) {
      store.dispatch({ type: "Tick" });
    }
    store.dispatch({ type: "Tick" });
    vi.advanceTimersByTime(AUTOSAVE_TICK_DEBOUNCE_MS - 1);
    await flushSaves();
    expect(await rawIdbGet(getSaveKey(state.gameId))).toBeNull();

    vi.advanceTimersByTime(1);
    await flushSaves();
    expect(await rawIdbGet(getSaveKey(state.gameId))).not.toBeNull();
  });

  it("flushes the latest tick state after coalescing multiple pending tick saves", async () => {
    await initPersistence();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, 1, AUTOSAVE_TICK_DEBOUNCE_MS);

    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "Tick" });
    vi.advanceTimersByTime(AUTOSAVE_TICK_DEBOUNCE_MS);
    await flushSaves();

    const loaded = await loadSave(state.gameId);
    expect(loaded?.tick).toBe(store.getState().tick);
  });

  it("stop function flushes pending autosave and halts future autosave", async () => {
    await initPersistence();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const state = newGame(42);
    const store = createGameStore(state);
    const stop = attachAutosave(store, 1, AUTOSAVE_TICK_DEBOUNCE_MS);

    store.dispatch({ type: "Tick" });
    stop();
    await flushSaves();

    expect((await loadSave(state.gameId))?.tick).toBe(1);

    store.dispatch({ type: "Tick" });
    vi.runAllTimers();
    await flushSaves();
    expect((await loadSave(state.gameId))?.tick).toBe(1);
  });

  it("flushes a pending debounced save when the page is hidden or closed", async () => {
    await initPersistence();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, 1, 60_000);

    store.dispatch({ type: "Tick" });
    await flushSaves();
    expect(await rawIdbGet(getSaveKey(state.gameId))).toBeNull();

    window.dispatchEvent(new Event("pagehide"));
    await flushSaves();
    expect((await loadSave(state.gameId))?.tick).toBe(1);

    store.dispatch({ type: "Tick" });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushSaves();
    expect((await loadSave(state.gameId))?.tick).toBe(2);
  });
});

// ── bootstrapStore ────────────────────────────────────────────────────────────

describe("session creation helpers", () => {
  it("creates a fresh hard-mode session by default", () => {
    const session = createFreshSession();

    expect(session.isFreshStart).toBe(true);
    expect(session.store.getState().tick).toBe(0);
    expect(session.store.getState().difficulty).toBe("hard");
  });

  it("starts a fresh session paused (speed 0) and keeps it JSON-serializable", () => {
    const session = createFreshSession();
    const { game } = session.store.getState();

    expect(game).toEqual({ speed: 0, paused: true });
    expect(JSON.parse(JSON.stringify(session.store.getState())).game).toEqual({ speed: 0, paused: true });
  });

  it("keeps the saved speed of a loaded session", async () => {
    const running = reduce(newGame(78), { type: "SetSpeed", speed: 2 });
    writeSave(running);

    const session = await createLoadedSession();

    expect(session?.store.getState().game).toEqual({ speed: 2, paused: false });
  });

  it("creates a fresh easy-mode session when requested", () => {
    const session = createFreshSession("easy");

    expect(session.isFreshStart).toBe(true);
    expect(session.store.getState().difficulty).toBe("easy");
  });

  it("creates a fresh session with a requested player name", () => {
    const session = createFreshSession({
      difficulty: "easy",
      playerName: "Acme Cloud",
    });

    expect(session.isFreshStart).toBe(true);
    expect(session.store.getState().difficulty).toBe("easy");
    expect(session.store.getState().player.name).toBe("Acme Cloud");
  });

  it("restores a loaded session when a save exists", async () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state);

    const session = await createLoadedSession(state.gameId);
    expect(session?.isFreshStart).toBe(false);
    expect(session?.store.getState().tick).toBe(1);
    expect(session?.store.getState().seed).toBe(77);
  });

  it("returns null when no saved session exists", async () => {
    expect(await createLoadedSession("missing-save")).toBeNull();
  });

  it("lifts a save's stale tick allowance to the current limit", async () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state, {}, {
      ...createInitialVerifiedRunState(state, { onlineEligible: true }),
      maxTickDelta: 5, // what saves written before the allowance was raised carry
    });

    const session = await createLoadedSession(state.gameId);

    expect(session?.verification.getState().maxTickDelta)
      .toBe(DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA);
  });
});

describe("bootstrapStore", () => {
  it("creates a fresh store when no save exists", async () => {
    const { store } = await bootstrapStore("non-existent");
    expect(store.getState().tick).toBe(0);
  });

  it("restores from an existing save", async () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state);

    const { store } = await bootstrapStore(state.gameId);
    expect(store.getState().tick).toBe(1);
    expect(store.getState().seed).toBe(77);
  });

  it("returns a stopAutosave function", async () => {
    const { stopAutosave } = await bootstrapStore(TEST_KEY);
    expect(typeof stopAutosave).toBe("function");
  });
});
