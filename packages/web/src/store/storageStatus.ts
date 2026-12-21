/**
 * What the player should know about save storage (#50): a tiny external store the session hook reads. Notices are
 * non-blocking; the app renders them in its existing status banner.
 */
import type { SaveBackendKind } from "./saveBackend.js";

export type StorageNoticeKind = "unavailable" | "quota" | "conflict";

export const STORAGE_NOTICE_MESSAGES: Record<StorageNoticeKind, string> = {
  unavailable:
    "Saving is unavailable in this browser (storage is blocked or private). You can keep playing, but progress will be lost when you close or reload this tab.",
  quota:
    "Your browser's storage is full, so the latest save could not be written. Free up space (or clear site data for other sites) to keep your progress.",
  conflict:
    "This game was also saved from another tab or window. The most recent save wins, so close the other one to avoid losing progress.",
};

/** How long a conflict warning stays up; a later conflict raises it again. */
export const CONFLICT_NOTICE_MS = 20_000;

const listeners = new Set<() => void>();
let notice: StorageNoticeKind | null = null;
let backendKind: SaveBackendKind | "pending" = "pending";
let conflictTimer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeStorageStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current notice text, or null. Stable between changes (usable as a `useSyncExternalStore` snapshot). */
export function getStorageNotice(): string | null {
  return notice ? STORAGE_NOTICE_MESSAGES[notice] : null;
}

export function getStorageNoticeKind(): StorageNoticeKind | null {
  return notice;
}

export function getStorageBackendKind(): SaveBackendKind | "pending" {
  return backendKind;
}

export function setStorageBackendKind(kind: SaveBackendKind): void {
  backendKind = kind;
  emit();
}

export function raiseStorageNotice(kind: StorageNoticeKind): void {
  if (conflictTimer) {
    clearTimeout(conflictTimer);
    conflictTimer = null;
  }
  // A "can't save at all" notice is not downgraded by a later, less severe one.
  if (notice === "unavailable" && kind !== "unavailable") return;
  if (kind === "conflict") {
    conflictTimer = setTimeout(() => {
      conflictTimer = null;
      if (notice === "conflict") clearStorageNotice();
    }, CONFLICT_NOTICE_MS);
  }
  if (notice === kind) return;
  notice = kind;
  emit();
}

export function clearStorageNotice(kind?: StorageNoticeKind): void {
  if (notice === null || (kind && notice !== kind)) return;
  notice = null;
  emit();
}

export function resetStorageStatusForTests(): void {
  if (conflictTimer) clearTimeout(conflictTimer);
  conflictTimer = null;
  notice = null;
  backendKind = "pending";
  listeners.clear();
}
