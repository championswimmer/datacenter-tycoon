import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { newGame, reduce } from "@datacenter-tycoon/game-logic";
import {
  loadSave,
  writeSave,
  clearSave,
  clearAllSaves,
  attachAutosave,
  bootstrapStore,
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
  invalidateSaveIndexCache,
} from "./persist.js";
import {
  createInitialVerifiedRunState,
  DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA,
} from "../online/verified-run.js";
import { createGameStore } from "./gameStore.js";

// ── localStorage mock ──────────────────────────────────────────────────────────

function makeLocalStorageMock() {
  const store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
    removeItem: vi.fn((key: string) => { delete store[key]; }),
    clear: vi.fn(() => { Object.keys(store).forEach((k) => delete store[k]); }),
    get _store() { return store; },
  };
}

const TEST_KEY = "test:save";

beforeEach(() => {
  vi.stubGlobal("localStorage", makeLocalStorageMock());
  invalidateSaveIndexCache();
});

afterEach(() => {
  vi.useRealTimers();
});

// ── loadSave ──────────────────────────────────────────────────────────────────

describe("loadSave", () => {
  it("returns null when nothing is stored", () => {
    expect(loadSave(TEST_KEY)).toBeNull();
  });

  it("round-trips a GameState through serialize / deserialize", () => {
    const state = newGame(99);
    writeSave(state);
    const loaded = loadSave(state.gameId);
    expect(loaded).not.toBeNull();
    expect(loaded!.seed).toBe(state.seed);
    expect(loaded!.tick).toBe(state.tick);
    expect(loaded!.player.cash).toBe(state.player.cash);
  });

  it("returns null and logs a warning on corrupt JSON", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = "corrupt-save";
    const fullKey = getSaveKey(key);
    localStorage.setItem(fullKey, "not-valid-json{{{");
    expect(loadSave(key)).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("returns null and logs a warning when envelope is missing saveVersion", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = "missing-version";
    const fullKey = getSaveKey(key);
    localStorage.setItem(fullKey, JSON.stringify({ state: {} }));
    expect(loadSave(key)).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

// ── writeSave ─────────────────────────────────────────────────────────────────

describe("writeSave", () => {
  it("writes to localStorage and records save-audit bytes", () => {
    const state = newGame(7);
    const audit = writeSave(state);
    expect(localStorage.setItem).toHaveBeenCalled();
    expect(audit?.payloadBytes).toBeGreaterThan(0);
    expect(audit?.indexBytes).toBeGreaterThan(0);
    expect(getLastSaveAudit()).toEqual(audit);
  });

  it("can inspect save storage without writing", () => {
    const state = newGame(13);
    const audit = inspectSaveStorage(state);

    expect(audit.payloadBytes).toBeGreaterThan(0);
    expect(audit.indexBytes).toBeGreaterThan(0);
    expect(audit.totalBytes).toBe(audit.payloadBytes + audit.indexBytes);
  });

  it("warns when payload/index size exceeds configured thresholds", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    writeSave(newGame(5), {
      payloadWarnBytes: SAVE_PAYLOAD_WARN_BYTES - SAVE_PAYLOAD_WARN_BYTES + 1,
      indexWarnBytes: SAVE_INDEX_WARN_BYTES - SAVE_INDEX_WARN_BYTES + 1,
    });

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Large save snapshot"));
    warnSpy.mockRestore();
  });

  it("silently swallows quota errors", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => writeSave(newGame(1))).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("quota was exceeded"));
    warnSpy.mockRestore();
  });
});

// ── clearSave ─────────────────────────────────────────────────────────────────

describe("clearSave", () => {
  it("removes the key from localStorage", () => {
    const state = newGame(1);
    writeSave(state);
    clearSave(state.gameId);
    expect(loadSave(state.gameId)).toBeNull();
  });
});

describe("clearAllSaves", () => {
  it("wipes all saves and the index", () => {
    const s1 = newGame(1);
    const s2 = newGame(2);
    writeSave(s1);
    writeSave(s2);

    expect(loadSave(s1.gameId)).not.toBeNull();
    expect(loadSave(s2.gameId)).not.toBeNull();

    clearAllSaves();

    expect(loadSave(s1.gameId)).toBeNull();
    expect(loadSave(s2.gameId)).toBeNull();
    expect(localStorage.getItem("datacenter-tycoon:save-index")).toBeNull();
  });
});

describe("save index helpers", () => {
  it("reports when saves exist and returns the latest save info", () => {
    const older = reduce(newGame(1), { type: "Tick" });
    const latest = reduce(newGame(2), { type: "Tick" });

    writeSave(older);
    writeSave(latest);

    expect(hasAnySaves()).toBe(true);
    expect(getLatestSaveInfo()?.gameId).toBe(latest.gameId);
  });

  it("memoizes index reads until the cache is invalidated", () => {
    const state = newGame(3);
    writeSave(state);
    vi.mocked(localStorage.getItem).mockClear();

    expect(getSaveIndex()).toHaveLength(1);
    expect(getLatestSaveInfo()?.gameId).toBe(state.gameId);
    expect(localStorage.getItem).not.toHaveBeenCalled();

    invalidateSaveIndexCache();
    expect(getSaveIndex()).toHaveLength(1);
    expect(localStorage.getItem).toHaveBeenCalledTimes(1);
  });

  it("returns false/null when no saves exist", () => {
    expect(hasAnySaves()).toBe(false);
    expect(getLatestSaveInfo()).toBeNull();
  });
});

// ── attachAutosave ────────────────────────────────────────────────────────────

describe("attachAutosave", () => {
  it("saves immediately on a non-Tick dispatch", () => {
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store);
    // Trigger something non-tick
    const firstRegionId = state.map.regions[0]!.id;
    store.dispatch({ type: "BuildDatacenter", specId: "garage" as any, dcId: "dc1" as any, regionId: firstRegionId });
    expect(loadSave(state.gameId)).not.toBeNull();
  });

  it("debounces tick autosaves until the threshold and timer elapse", () => {
    vi.useFakeTimers();
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, AUTOSAVE_EVERY_TICKS, AUTOSAVE_TICK_DEBOUNCE_MS);
    const setItemSpy = vi.spyOn(localStorage, "setItem");
    setItemSpy.mockClear();

    for (let i = 0; i < AUTOSAVE_EVERY_TICKS - 1; i++) {
      store.dispatch({ type: "Tick" });
    }

    expect(setItemSpy).not.toHaveBeenCalled();

    store.dispatch({ type: "Tick" });
    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(AUTOSAVE_TICK_DEBOUNCE_MS - 1);
    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(setItemSpy).toHaveBeenCalled();
  });

  it("flushes the latest tick state after coalescing multiple pending tick saves", () => {
    vi.useFakeTimers();
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, 1, AUTOSAVE_TICK_DEBOUNCE_MS);

    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "Tick" });
    vi.advanceTimersByTime(AUTOSAVE_TICK_DEBOUNCE_MS);

    const loaded = loadSave(state.gameId);
    expect(loaded?.tick).toBe(store.getState().tick);
  });

  it("stop function flushes pending autosave and halts future autosave", () => {
    vi.useFakeTimers();
    const state = newGame(42);
    const store = createGameStore(state);
    const stop = attachAutosave(store, 1, AUTOSAVE_TICK_DEBOUNCE_MS);

    store.dispatch({ type: "Tick" });
    stop();

    expect(loadSave(state.gameId)?.tick).toBe(1);

    const setItemSpy = vi.spyOn(localStorage, "setItem");
    setItemSpy.mockClear();
    store.dispatch({ type: "Tick" });
    vi.runAllTimers();
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it("loaded state matches state at time of autosave", () => {
    vi.useFakeTimers();
    const state = newGame(42);
    const store = createGameStore(state);
    attachAutosave(store, 1, AUTOSAVE_TICK_DEBOUNCE_MS);
    store.dispatch({ type: "Tick" });
    store.dispatch({ type: "Tick" });
    vi.advanceTimersByTime(AUTOSAVE_TICK_DEBOUNCE_MS);

    const loaded = loadSave(state.gameId);
    expect(loaded!.tick).toBe(store.getState().tick);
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

  it("keeps the saved speed of a loaded session", () => {
    const running = reduce(newGame(78), { type: "SetSpeed", speed: 2 });
    writeSave(running);

    const session = createLoadedSession();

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

  it("restores a loaded session when a save exists", () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state);

    const session = createLoadedSession(state.gameId);
    expect(session?.isFreshStart).toBe(false);
    expect(session?.store.getState().tick).toBe(1);
    expect(session?.store.getState().seed).toBe(77);
  });

  it("returns null when no saved session exists", () => {
    expect(createLoadedSession("missing-save")).toBeNull();
  });

  it("lifts a save's stale tick allowance to the current limit", () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state, {}, {
      ...createInitialVerifiedRunState(state, { onlineEligible: true }),
      maxTickDelta: 5, // what saves written before the allowance was raised carry
    });

    const session = createLoadedSession(state.gameId);

    expect(session?.verification.getState().maxTickDelta)
      .toBe(DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA);
  });
});

describe("bootstrapStore", () => {
  it("creates a fresh store when no save exists", () => {
    const { store } = bootstrapStore("non-existent");
    expect(store.getState().tick).toBe(0);
  });

  it("restores from an existing save", () => {
    const state = reduce(newGame(77), { type: "Tick" });
    writeSave(state);

    const { store } = bootstrapStore(state.gameId);
    expect(store.getState().tick).toBe(1);
    expect(store.getState().seed).toBe(77);
  });

  it("returns a stopAutosave function", () => {
    const { stopAutosave } = bootstrapStore(TEST_KEY);
    expect(typeof stopAutosave).toBe("function");
  });
});
