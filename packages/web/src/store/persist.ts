import {
  deserialize,
  newGame,
  reduce,
  SAVE_VERSION,
  serialize,
} from "@datacenter-tycoon/game-logic";
import type { Difficulty, GameState } from "@datacenter-tycoon/game-logic";
import {
  appendVerificationAction,
  createInitialVerifiedRunState,
  createLegacyLocalOnlyVerifiedRunState,
  createVerifiedRunController,
  restoreVerifiedRunState,
  type WebVerifiedRunController,
  type WebVerifiedRunState,
} from "../online/verified-run.js";
import { createGameStore } from "./gameStore.js";
import type { GameStore } from "./gameStore.js";
import { attachAudioEvents } from "./audioEvents.js";
import {
  isQuotaExceededError,
  openFallbackBackend,
  openSaveBackend,
  usableLocalStorage,
  listStorageKeys,
  type SaveBackend,
} from "./saveBackend.js";
import { mergeSaveIndexes, migrateLocalStorageSaves, SAVE_INDEX_KEY, SAVE_PREFIX } from "./saveMigration.js";
import {
  clearStorageNotice,
  raiseStorageNotice,
  setStorageBackendKind,
} from "./storageStatus.js";

/**
 * Save persistence (#50). Game saves live in IndexedDB (`saveBackend.ts`), with a localStorage fallback and a one-time,
 * verified migration of old localStorage saves (`saveMigration.ts`). Reads are async (`initPersistence`, `loadSaveData`);
 * the save index is mirrored in memory so the start screen and autosave can use it synchronously once initialised.
 * Writes are async too, but `writeSaveData` stays synchronous to its caller: it serializes immediately (so the snapshot is
 * the state at call time) and hands the payload to a serial, coalescing write queue.
 *
 * The envelope (`APP_SAVE_VERSION`) and the game save format are unchanged: only where the strings live moved.
 */
const APP_SAVE_VERSION = 1;
const BYTE_ENCODER = new TextEncoder();
const CHANNEL_NAME = "datacenter-tycoon:saves";
/** Identifies this tab in the index (`writer`) so a tab can tell its own writes from another tab's. */
const TAB_ID = Math.random().toString(36).slice(2, 10);

let backend: SaveBackend | null = null;
let initPromise: Promise<void> | null = null;
let ready = false;
let saveIndexCache: SaveInfo[] | null = null;
let lastSaveAudit: SaveStorageAudit | null = null;
let savesSuspended = false;
let channel: BroadcastChannel | null = null;
/** Revision of each game's index entry as this tab last read or wrote it (for conflict detection). */
const knownRevisions = new Map<string, number>();
/** Games this tab is currently running (an autosave is attached). */
const activeGames = new Set<string>();
const indexListeners = new Set<() => void>();

export function getSaveKey(gameId: string): string {
  return `${SAVE_PREFIX}:${gameId}`;
}

export { SAVE_INDEX_KEY };

export interface SaveInfo {
  gameId: string;
  tick: number;
  cash: number;
  playerName: string;
  updatedAt: number;
  /** Bumped on every write of this game (conflict detection across tabs). Absent on saves written before #50. */
  rev?: number;
  /** The tab that wrote `rev`. */
  writer?: string;
}

export interface SaveStorageAudit {
  payloadBytes: number;
  indexBytes: number;
  totalBytes: number;
}

export interface SaveWriteOptions {
  payloadWarnBytes?: number;
  indexWarnBytes?: number;
}

export interface SaveData {
  state: GameState;
  verification: WebVerifiedRunState | null;
}

interface AppSaveEnvelope {
  appSaveVersion: number;
  save: unknown;
  verification?: WebVerifiedRunState;
}

export const SAVE_PAYLOAD_WARN_BYTES = 128 * 1024;
export const SAVE_INDEX_WARN_BYTES = 32 * 1024;

function cloneSaveInfo(info: SaveInfo): SaveInfo {
  return { ...info };
}

function cloneSaveIndex(index: SaveInfo[]): SaveInfo[] {
  return index.map(cloneSaveInfo);
}

function byteLength(value: string): number {
  return BYTE_ENCODER.encode(value).byteLength;
}

function buildSaveInfo(state: GameState, updatedAt = Date.now()): SaveInfo {
  return {
    gameId: state.gameId,
    tick: state.tick,
    cash: state.player.cash,
    playerName: state.player.name,
    updatedAt,
  };
}

function upsertSaveIndex(index: SaveInfo[], info: SaveInfo): SaveInfo[] {
  const nextIndex = cloneSaveIndex(index);
  const existingIndex = nextIndex.findIndex((entry) => entry.gameId === info.gameId);

  if (existingIndex >= 0) {
    nextIndex.splice(existingIndex, 1);
  }

  nextIndex.unshift(cloneSaveInfo(info));
  return nextIndex;
}

function parseSaveIndex(raw: string | null): SaveInfo[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is SaveInfo =>
      typeof entry === "object" && entry !== null && typeof (entry as SaveInfo).gameId === "string");
  } catch {
    return [];
  }
}

function setSaveIndexCache(index: SaveInfo[]): void {
  saveIndexCache = cloneSaveIndex(index);
  for (const listener of [...indexListeners]) listener();
}

export function invalidateSaveIndexCache(): void {
  saveIndexCache = null;
}

/** Calls `listener` whenever the in-memory save index changes (this tab's writes, or another tab's via BroadcastChannel). */
export function subscribeSaveIndex(listener: () => void): () => void {
  indexListeners.add(listener);
  return () => {
    indexListeners.delete(listener);
  };
}

/** The save index, newest first. Empty until `initPersistence()` has resolved. */
export function getSaveIndex(): SaveInfo[] {
  return saveIndexCache ? cloneSaveIndex(saveIndexCache) : [];
}

export function getLatestSaveInfo(): SaveInfo | null {
  return getSaveIndex()[0] ?? null;
}

export function hasAnySaves(): boolean {
  return getLatestSaveInfo() !== null;
}

async function readIndexIntoCache(): Promise<void> {
  try {
    const stored = parseSaveIndex(await backend!.get(SAVE_INDEX_KEY));
    // Our own not-yet-written saves stay visible.
    setSaveIndexCache(pending.size === 0
      ? stored
      : mergeSaveIndexes(stored, [...pending.values()].map((entry) => entry.info)));
  } catch (err) {
    console.warn("[persist] Failed to read the save index:", err);
    if (!saveIndexCache) setSaveIndexCache([]);
  }
}

/** Re-reads the index from the store (another tab may have written). */
export async function refreshSaveIndex(): Promise<SaveInfo[]> {
  await initPersistence();
  await readIndexIntoCache();
  return getSaveIndex();
}

function buildSaveIndexSnapshot(state: GameState, updatedAt = Date.now()): {
  index: SaveInfo[];
  latest: SaveInfo;
  indexJson: string;
  indexBytes: number;
} {
  const latest = buildSaveInfo(state, updatedAt);
  const index = upsertSaveIndex(getSaveIndex(), latest);
  const indexJson = JSON.stringify(index);

  return {
    index,
    latest,
    indexJson,
    indexBytes: byteLength(indexJson),
  };
}

function isAppSaveEnvelope(value: unknown): value is AppSaveEnvelope {
  return Boolean(value)
    && typeof value === "object"
    && typeof (value as { appSaveVersion?: unknown }).appSaveVersion === "number"
    && "save" in (value as Record<string, unknown>);
}

function serializeSaveData(data: SaveData): string {
  const save = JSON.parse(serialize(data.state)) as unknown;
  return JSON.stringify({
    appSaveVersion: APP_SAVE_VERSION,
    save,
    verification: data.verification ?? undefined,
  } satisfies AppSaveEnvelope);
}

function deserializeSaveData(raw: string): SaveData {
  const parsed = JSON.parse(raw) as unknown;

  if (isAppSaveEnvelope(parsed)) {
    return {
      state: deserialize(JSON.stringify(parsed.save)),
      verification: parsed.verification ? restoreVerifiedRunState(parsed.verification) : null,
    };
  }

  return {
    state: deserialize(raw),
    verification: null,
  };
}

export function inspectSaveStorage(
  state: GameState,
  verification: WebVerifiedRunState | null = null,
  updatedAt = Date.now(),
): SaveStorageAudit {
  const payloadBytes = byteLength(serializeSaveData({ state, verification }));
  const { indexBytes } = buildSaveIndexSnapshot(state, updatedAt);

  return {
    payloadBytes,
    indexBytes,
    totalBytes: payloadBytes + indexBytes,
  };
}

export function getLastSaveAudit(): SaveStorageAudit | null {
  return lastSaveAudit;
}

/** Browser storage usage/quota in bytes, when the browser reports it (`navigator.storage.estimate()`). */
export async function estimateStorage(): Promise<{ usage: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.usage === undefined || estimate.quota === undefined) return null;
    return { usage: estimate.usage, quota: estimate.quota };
  } catch {
    return null;
  }
}

function warnIfSaveIsLarge(
  audit: SaveStorageAudit,
  payloadWarnBytes: number,
  indexWarnBytes: number,
): void {
  if (audit.payloadBytes > payloadWarnBytes || audit.indexBytes > indexWarnBytes) {
    console.warn(
      `[persist] Large save snapshot: payload=${audit.payloadBytes}B, index=${audit.indexBytes}B, total=${audit.totalBytes}B`,
    );
  }
}

// ── Backend lifecycle ────────────────────────────────────────────────────────────

function describeLegacySave(raw: string): SaveInfo | null {
  try {
    const { state } = deserializeSaveData(raw);
    return buildSaveInfo(state, 0);
  } catch {
    return null;
  }
}

/**
 * Opens the best available store once (IndexedDB → localStorage → memory), migrates old localStorage saves, and loads the
 * save index. Idempotent and never rejects. Call it before reading saves; `useAppSession` does.
 */
export function initPersistence(): Promise<void> {
  initPromise ??= (async () => {
    const opened = await openSaveBackend(SAVE_INDEX_KEY);
    backend = opened.backend;
    setStorageBackendKind(backend.kind);

    if (opened.indexedDbError && backend.kind !== "indexeddb") {
      console.warn(`[persist] IndexedDB unavailable, saving to ${backend.kind}:`, opened.indexedDbError);
    }
    if (backend.kind === "memory") raiseStorageNotice("unavailable");

    const storage = usableLocalStorage();
    if (backend.kind === "indexeddb" && storage) {
      try {
        const result = await migrateLocalStorageSaves({
          backend,
          storage,
          saveKeyFor: getSaveKey,
          parseIndex: parseSaveIndex,
          describeSave: describeLegacySave,
        });
        if (result.skipped > 0) {
          console.warn(`[persist] ${result.skipped} localStorage save(s) could not be migrated yet; they stay where they are.`);
        }
      } catch (err) {
        console.warn("[persist] localStorage save migration failed; old saves are left untouched:", err);
      }
    }

    await readIndexIntoCache();
    attachCrossTabChannel();
    ready = true;
  })();
  return initPromise;
}

/** True once `initPersistence()` has resolved: the save index can then be read synchronously (no loading state needed). */
export function isPersistenceReady(): boolean {
  return ready;
}

/** Moves to localStorage (or memory) after IndexedDB failed mid-session; the migration picks the saves up next load. */
function degradeBackend(reason: unknown): void {
  const previous = backend;
  console.warn("[persist] IndexedDB failed, falling back to localStorage:", reason);
  backend = openFallbackBackend();
  setStorageBackendKind(backend.kind);
  try {
    previous?.close();
  } catch {
    // already closed
  }
  if (backend.kind === "memory") raiseStorageNotice("unavailable");
}

// ── Multi-tab ────────────────────────────────────────────────────────────────────

interface SaveBroadcast {
  type: "saved" | "cleared";
  gameId?: string;
  rev?: number;
  writer: string;
}

function attachCrossTabChannel(): void {
  if (channel || typeof BroadcastChannel === "undefined") return;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<SaveBroadcast>) => {
      const message = event.data;
      if (!message || message.writer === TAB_ID) return;
      if (message.type === "saved" && message.gameId && activeGames.has(message.gameId)) {
        // Someone else is saving the game this tab is running.
        if (message.rev !== undefined) knownRevisions.set(message.gameId, message.rev);
        raiseStorageNotice("conflict");
      }
      void refreshSaveIndex();
    };
  } catch {
    channel = null;
  }
}

function broadcast(message: Omit<SaveBroadcast, "writer">): void {
  try {
    channel?.postMessage({ ...message, writer: TAB_ID } satisfies SaveBroadcast);
  } catch {
    // closed channel: other tabs just refresh on their next read
  }
}

// ── Write queue ──────────────────────────────────────────────────────────────────

interface QueuedWrite {
  gameId: string;
  payloadJson: string;
  info: SaveInfo;
}

/** Latest unwritten snapshot per game: a newer save for the same game replaces an older one still waiting. */
const pending = new Map<string, QueuedWrite>();
let draining: Promise<void> | null = null;

async function commitWrite(target: SaveBackend, write: QueuedWrite): Promise<void> {
  let conflict = false;
  let committed: SaveInfo[] = [];
  let revision = 0;
  await target.commit({
    set: [[getSaveKey(write.gameId), write.payloadJson]],
    index: {
      key: SAVE_INDEX_KEY,
      update: (current) => {
        const stored = parseSaveIndex(current);
        const existing = stored.find((entry) => entry.gameId === write.gameId);
        const known = knownRevisions.get(write.gameId);
        conflict = existing !== undefined
          && known !== undefined
          && (existing.rev ?? 0) !== known
          && existing.writer !== TAB_ID;
        revision = (existing?.rev ?? 0) + 1;
        committed = upsertSaveIndex(stored, { ...write.info, rev: revision, writer: TAB_ID });
        return JSON.stringify(committed);
      },
    },
  });
  knownRevisions.set(write.gameId, revision);
  setSaveIndexCache(committed);
  broadcast({ type: "saved", gameId: write.gameId, rev: revision });
  clearStorageNotice("quota");
  if (conflict) raiseStorageNotice("conflict");
}

async function performWrite(write: QueuedWrite): Promise<void> {
  if (!backend) await initPersistence();
  if (savesSuspended) return;
  try {
    await commitWrite(backend!, write);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      raiseStorageNotice("quota");
      console.warn(`[persist] Failed to write save because storage quota was exceeded (payload=${byteLength(write.payloadJson)}B).`);
      return;
    }
    if (backend!.kind === "indexeddb") {
      degradeBackend(err);
      try {
        await commitWrite(backend!, write);
        return;
      } catch (retryErr) {
        if (isQuotaExceededError(retryErr)) raiseStorageNotice("quota");
        else raiseStorageNotice("unavailable");
        console.warn("[persist] Failed to write save:", retryErr);
        return;
      }
    }
    raiseStorageNotice(backend!.kind === "memory" ? "unavailable" : "quota");
    console.warn("[persist] Failed to write save:", err);
  }
}

function drain(): Promise<void> {
  if (draining) return draining;
  draining = (async () => {
    try {
      while (pending.size > 0) {
        const [gameId, write] = pending.entries().next().value as [string, QueuedWrite];
        pending.delete(gameId);
        await performWrite(write);
      }
    } finally {
      draining = null;
    }
  })();
  return draining;
}

/** Resolves once every save handed to `writeSaveData` so far has been written (or has failed and been reported). */
export async function flushSaves(): Promise<void> {
  while (draining || pending.size > 0) {
    await drain();
  }
}

/**
 * Writes a snapshot and proves that the persistent backend can read that exact snapshot back. Autosaves intentionally keep
 * this API separate: a switch must not navigate when a quota/error caused `performWrite` to discard the write.
 */
export async function writeSaveDataAndVerify(data: SaveData): Promise<boolean> {
  if (!writeSaveData(data)) return false;
  await flushSaves();
  if (!backend || backend.kind === "memory") return false;

  const committed = await loadSaveData(data.state.gameId);
  if (!committed) return false;
  return serializeSaveData(committed) === serializeSaveData(data);
}

/** Stops further writes (used right before a reset reloads the page, so a running game cannot recreate what is cleared). */
export function suspendSaves(): void {
  savesSuspended = true;
  pending.clear();
}

export function getCurrentGameId(): string | null {
  return getLatestSaveInfo()?.gameId ?? null;
}

export const AUTOSAVE_EVERY_TICKS = 5;
export const AUTOSAVE_TICK_DEBOUNCE_MS = 150;

export async function loadSaveData(keyOrGameId: string): Promise<SaveData | null> {
  try {
    await initPersistence();
    const key = keyOrGameId.includes(":") ? keyOrGameId : getSaveKey(keyOrGameId);
    const raw = await backend!.get(key);
    if (!raw) return null;
    const data = deserializeSaveData(raw);
    const entry = (await refreshSaveIndex()).find((info) => info.gameId === data.state.gameId);
    knownRevisions.set(data.state.gameId, entry?.rev ?? 0);
    return data;
  } catch (err) {
    console.warn("[persist] Failed to load save — starting fresh:", err);
    return null;
  }
}

/**
 * Whether the stored save was written by another version of the game, which can no longer be loaded. Cheap: it reads the
 * envelope's version without deserializing. A missing or unreadable save is not "outdated".
 */
export async function isSaveOutdated(gameId: string): Promise<boolean> {
  try {
    await initPersistence();
    const raw = await backend!.get(getSaveKey(gameId));
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { save?: { saveVersion?: unknown }; saveVersion?: unknown };
    const saveVersion = (isAppSaveEnvelope(parsed) ? parsed.save as { saveVersion?: unknown } : parsed).saveVersion;
    return typeof saveVersion === "number" && saveVersion !== SAVE_VERSION;
  } catch {
    return false;
  }
}

export async function loadSave(keyOrGameId: string): Promise<GameState | null> {
  return (await loadSaveData(keyOrGameId))?.state ?? null;
}

/**
 * Queues a save. Serialization (and so the snapshot) happens now; the write happens asynchronously, one at a time, with a
 * newer snapshot of the same game replacing one still waiting. Returns the size audit, or null if it could not be serialized.
 */
export function writeSaveData(
  data: SaveData,
  options: SaveWriteOptions = {},
): SaveStorageAudit | null {
  const payloadWarnBytes = options.payloadWarnBytes ?? SAVE_PAYLOAD_WARN_BYTES;
  const indexWarnBytes = options.indexWarnBytes ?? SAVE_INDEX_WARN_BYTES;

  if (savesSuspended) return lastSaveAudit;

  try {
    const payloadJson = serializeSaveData(data);
    const payloadBytes = byteLength(payloadJson);
    const { index, latest, indexBytes } = buildSaveIndexSnapshot(data.state);

    pending.set(data.state.gameId, { gameId: data.state.gameId, payloadJson, info: latest });
    setSaveIndexCache(index);
    void drain();

    lastSaveAudit = {
      payloadBytes,
      indexBytes,
      totalBytes: payloadBytes + indexBytes,
    };
    warnIfSaveIsLarge(lastSaveAudit, payloadWarnBytes, indexWarnBytes);
    return lastSaveAudit;
  } catch (err) {
    console.warn("[persist] Failed to write save:", err);
    return null;
  }
}

export function writeSave(
  state: GameState,
  options: SaveWriteOptions = {},
  verification: WebVerifiedRunState | null = null,
): SaveStorageAudit | null {
  return writeSaveData({ state, verification }, options);
}

export async function clearSave(gameId: string): Promise<void> {
  pending.delete(gameId);
  await flushSaves();
  await initPersistence();
  knownRevisions.delete(gameId);
  try {
    await backend!.commit({
      remove: [getSaveKey(gameId)],
      index: {
        key: SAVE_INDEX_KEY,
        update: (current) => JSON.stringify(parseSaveIndex(current).filter((entry) => entry.gameId !== gameId)),
      },
    });
    setSaveIndexCache(getSaveIndex().filter((entry) => entry.gameId !== gameId));
    broadcast({ type: "cleared", gameId });
  } catch (err) {
    console.warn("[persist] Failed to clear save:", err);
  }
}

export async function clearAllSaves(): Promise<void> {
  pending.clear();
  try {
    await flushSaves();
    await initPersistence();
    const keys = await backend!.keys(SAVE_PREFIX);
    await backend!.commit({ remove: [...keys, SAVE_INDEX_KEY] });
    // Anything an interrupted migration left in localStorage would be re-imported on the next load.
    const storage = usableLocalStorage();
    if (storage) {
      for (const key of listStorageKeys(storage, SAVE_PREFIX)) storage.removeItem(key);
      storage.removeItem(SAVE_INDEX_KEY);
    }
    knownRevisions.clear();
    setSaveIndexCache([]);
    lastSaveAudit = null;
    broadcast({ type: "cleared" });
  } catch (err) {
    console.warn("[persist] Failed to clear all saves:", err);
  }
}

/** Test-only: forget every module-level handle so the next call re-detects storage from scratch. */
export async function resetPersistenceForTests(): Promise<void> {
  pending.clear();
  try {
    await draining;
  } catch {
    // ignore
  }
  backend?.close();
  channel?.close();
  channel = null;
  backend = null;
  initPromise = null;
  ready = false;
  saveIndexCache = null;
  lastSaveAudit = null;
  savesSuspended = false;
  knownRevisions.clear();
  activeGames.clear();
  indexListeners.clear();
}

export function attachAutosave(
  store: GameStore,
  verificationOrEveryTicks: WebVerifiedRunController | number = createVerifiedRunController(
    createLegacyLocalOnlyVerifiedRunState(store.getState()),
  ),
  everyTicksOrDebounceMs = AUTOSAVE_EVERY_TICKS,
  tickDebounceMs = AUTOSAVE_TICK_DEBOUNCE_MS,
): () => void {
  const verification = typeof verificationOrEveryTicks === "number"
    ? createVerifiedRunController(createLegacyLocalOnlyVerifiedRunState(store.getState()))
    : verificationOrEveryTicks;
  const everyTicks = typeof verificationOrEveryTicks === "number"
    ? verificationOrEveryTicks
    : everyTicksOrDebounceMs;
  const resolvedTickDebounceMs = typeof verificationOrEveryTicks === "number"
    ? everyTicksOrDebounceMs
    : tickDebounceMs;
  let lastSavedTick = store.getState().tick;
  const gameId = store.getState().gameId;
  activeGames.add(gameId);
  let pendingState: GameState | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPendingSave = () => {
    if (!pendingState) {
      return;
    }

    writeSaveData({ state: pendingState, verification: verification.getState() });
    lastSavedTick = pendingState.tick;
    pendingState = null;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const scheduleTickSave = (state: GameState) => {
    pendingState = state;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
    }
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      flushPendingSave();
    }, resolvedTickDebounceMs);
  };

  const unsubscribe = store.subscribe(() => {
    const state = store.getState();
    const lastAction = store.getLastAction();
    const isTick = lastAction?.type === "Tick";

    if (isTick) {
      if (state.tick - lastSavedTick >= everyTicks) {
        scheduleTickSave(state);
      }
      return;
    }

    pendingState = null;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    writeSaveData({ state, verification: verification.getState() });
    lastSavedTick = state.tick;
  });

  // The debounced tick save must not be lost when the tab is hidden or closed. Enqueueing starts the IndexedDB
  // transaction synchronously (the backend is already open), which browsers let finish during pagehide.
  const flushOnLeave = () => {
    flushPendingSave();
  };
  const flushWhenHidden = () => {
    if (document.visibilityState === "hidden") flushPendingSave();
  };
  const canListen = typeof window !== "undefined" && typeof document !== "undefined";
  if (canListen) {
    window.addEventListener("pagehide", flushOnLeave);
    document.addEventListener("visibilitychange", flushWhenHidden);
  }

  return () => {
    flushPendingSave();
    unsubscribe();
    if (canListen) {
      window.removeEventListener("pagehide", flushOnLeave);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    }
    activeGames.delete(gameId);
  };
}

export interface StoreSession {
  store: GameStore;
  verification: WebVerifiedRunController;
  stopAutosave: () => void;
  isFreshStart: boolean;
}

interface CreateStoreSessionOptions {
  initialVerification?: WebVerifiedRunState | null;
  onlineEligible?: boolean;
}

function createStoreSession(
  initial: GameState,
  isFreshStart: boolean,
  options: CreateStoreSessionOptions = {},
): StoreSession {
  const verification = createVerifiedRunController(
    options.initialVerification
      ?? createInitialVerifiedRunState(initial, { onlineEligible: options.onlineEligible }),
  );
  const store = createGameStore(initial, {
    onDispatch(action) {
      verification.update((current) => appendVerificationAction(current, action));
    },
  });
  const stopAutosave = attachAutosave(store, verification);
  const stopAudioEvents = attachAudioEvents(store);

  return {
    store,
    verification,
    stopAutosave: () => {
      stopAutosave();
      stopAudioEvents();
    },
    isFreshStart,
  };
}

async function loadSavedData(gameId?: string): Promise<SaveData | null> {
  // A save queued by the session that just ended must be on disk before it is read back.
  await flushSaves();
  if (gameId) {
    return loadSaveData(getSaveKey(gameId));
  }

  await initPersistence();
  const latestSave = getLatestSaveInfo();
  if (latestSave) {
    return loadSaveData(getSaveKey(latestSave.gameId));
  }

  // The pre-index single-slot key (only reachable while a migration could not move it).
  return loadSaveData(SAVE_PREFIX);
}

export interface CreateFreshSessionOptions {
  difficulty?: Difficulty;
  playerName?: string;
  onlineEligible?: boolean;
}

export function createFreshSession(
  options: Difficulty | CreateFreshSessionOptions = "hard",
): StoreSession {
  const resolvedOptions = typeof options === "string"
    ? { difficulty: options }
    : options;

  // A new game starts paused: the player lays out their first rack before the clock runs (`useFirstRackNudge` then prompts
  // them to press play). Done here, not in `newGame()`, so the CLI and the server keep their defaults; loaded saves keep
  // whatever speed they were saved with.
  const state = reduce(
    newGame(Math.floor(Math.random() * 2 ** 31), {
      difficulty: resolvedOptions.difficulty,
      playerName: resolvedOptions.playerName,
    }),
    { type: "SetSpeed", speed: 0 },
  );

  return createStoreSession(state, true, {
    onlineEligible: resolvedOptions.onlineEligible,
  });
}

export async function createLoadedSession(
  gameId?: string,
  options: { onlineEligible?: boolean } = {},
): Promise<StoreSession | null> {
  const saved = await loadSavedData(gameId);
  if (!saved) {
    return null;
  }

  return createStoreSession(saved.state, false, {
    onlineEligible: options.onlineEligible,
    initialVerification: saved.verification
      ?? createLegacyLocalOnlyVerifiedRunState(saved.state),
  });
}

export async function bootstrapStore(gameId?: string): Promise<StoreSession> {
  return (await createLoadedSession(gameId)) ?? createFreshSession();
}

