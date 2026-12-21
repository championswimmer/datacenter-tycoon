import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStorageNotice,
  getStorageBackendKind,
  getStorageNotice,
  getStorageNoticeKind,
  raiseStorageNotice,
  resetStorageStatusForTests,
  setStorageBackendKind,
  STORAGE_NOTICE_MESSAGES,
  subscribeStorageStatus,
} from "./storageStatus.js";

beforeEach(() => resetStorageStatusForTests());
afterEach(() => vi.useRealTimers());

describe("storage status", () => {
  it("notifies subscribers on change only, and not after unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeStorageStatus(listener);
    raiseStorageNotice("quota");
    raiseStorageNotice("quota");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getStorageNotice()).toBe(STORAGE_NOTICE_MESSAGES.quota);
    clearStorageNotice("conflict"); // a different kind: untouched
    expect(getStorageNoticeKind()).toBe("quota");
    clearStorageNotice("quota");
    expect(getStorageNotice()).toBeNull();
    clearStorageNotice();
    unsubscribe();
    raiseStorageNotice("conflict");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("never downgrades 'unavailable' to a less severe notice", () => {
    raiseStorageNotice("unavailable");
    raiseStorageNotice("conflict");
    raiseStorageNotice("quota");
    expect(getStorageNoticeKind()).toBe("unavailable");
  });

  it("tracks the active backend", () => {
    expect(getStorageBackendKind()).toBe("pending");
    setStorageBackendKind("indexeddb");
    expect(getStorageBackendKind()).toBe("indexeddb");
  });

  it("restarts the conflict timer on a repeated conflict and replaces a conflict with a quota notice", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    raiseStorageNotice("conflict");
    vi.advanceTimersByTime(15_000);
    raiseStorageNotice("conflict");
    vi.advanceTimersByTime(15_000);
    expect(getStorageNoticeKind()).toBe("conflict");
    raiseStorageNotice("quota");
    vi.advanceTimersByTime(60_000);
    expect(getStorageNoticeKind()).toBe("quota");
  });
});
