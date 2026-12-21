/**
 * Key/value backends for game saves (#50).
 *
 * Saves are whole JSON strings under string keys, plus one index key. Three interchangeable backends:
 *  - `indexeddb`: the primary store (one object store, out-of-line string keys; a tiny `idb-keyval`-style wrapper, no dependency).
 *  - `localstorage`: the fallback when IndexedDB is missing or throws (Safari private mode on older versions, some webviews).
 *  - `memory`: last resort when neither persists; the caller shows a notice.
 *
 * `commit` applies sets/removes and a read-modify-write of the index in ONE step (a single IndexedDB readwrite transaction),
 * so two tabs rewriting the index can never lose each other's entries.
 */

export const DB_NAME = "datacenter-tycoon";
export const DB_VERSION = 1;
export const STORE_NAME = "kv";
const OPEN_TIMEOUT_MS = 5_000;

export type SaveBackendKind = "indexeddb" | "localstorage" | "memory";

export type IndexUpdater = (current: string | null) => string;

export interface CommitBatch {
  set?: ReadonlyArray<readonly [key: string, value: string]>;
  remove?: ReadonlyArray<string>;
  /** Reads the stored value at `key`, and stores whatever `update` returns, atomically with the other operations. */
  index?: { key: string; update: IndexUpdater };
}

export interface SaveBackend {
  readonly kind: SaveBackendKind;
  get(key: string): Promise<string | null>;
  keys(prefix: string): Promise<string[]>;
  commit(batch: CommitBatch): Promise<void>;
  close(): void;
}

export function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { name: unknown }).name)
    : "";
}

export function isQuotaExceededError(error: unknown): boolean {
  const name = errorName(error);
  return name === "QuotaExceededError"
    || name === "NS_ERROR_DOM_QUOTA_REACHED"
    || (typeof error === "object" && error !== null && (error as { code?: unknown }).code === 22);
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(
      () => settle(() => reject(new Error("IndexedDB open timed out"))),
      OPEN_TIMEOUT_MS,
    );
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      settle(() => reject(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => settle(() => resolve(request.result));
    request.onerror = () => settle(() => reject(request.error ?? new Error("IndexedDB open failed")));
    request.onblocked = () => settle(() => reject(new Error("IndexedDB open blocked")));
  });
}

function indexedDbBackend(db: IDBDatabase): SaveBackend {
  let closed = false;
  db.onversionchange = () => {
    closed = true;
    db.close();
  };
  db.onclose = () => {
    closed = true;
  };

  const transact = (
    mode: IDBTransactionMode,
    body: (store: IDBObjectStore, abort: (reason: unknown) => void) => void,
  ): Promise<void> => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error("IndexedDB connection is closed"));
      return;
    }
    let failure: unknown = null;
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (error) {
      reject(error);
      return;
    }
    const abort = (reason: unknown) => {
      failure = reason;
      try {
        tx.abort();
      } catch {
        reject(reason);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(failure ?? tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(failure ?? tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    try {
      body(tx.objectStore(STORE_NAME), abort);
    } catch (error) {
      abort(error);
    }
  });

  const read = <T>(body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    let request: IDBRequest<T>;
    return transact("readonly", (store) => {
      request = body(store);
    }).then(() => request.result);
  };

  return {
    kind: "indexeddb",
    get: (key) => read((store) => store.get(key)).then((value) => (typeof value === "string" ? value : null)),
    keys: (prefix) => read((store) => store.getAllKeys()).then((all) =>
      all.filter((key): key is string => typeof key === "string" && key.startsWith(prefix))),
    commit: (batch) => transact("readwrite", (store, abort) => {
      for (const [key, value] of batch.set ?? []) store.put(value, key);
      for (const key of batch.remove ?? []) store.delete(key);
      const index = batch.index;
      if (index) {
        const request = store.get(index.key);
        request.onsuccess = () => {
          try {
            const current = typeof request.result === "string" ? request.result : null;
            store.put(index.update(current), index.key);
          } catch (error) {
            abort(error);
          }
        };
      }
    }),
    close: () => {
      closed = true;
      db.close();
    },
  };
}

function localStorageBackend(storage: Storage): SaveBackend {
  return {
    kind: "localstorage",
    get: (key) => Promise.resolve().then(() => storage.getItem(key)),
    keys: (prefix) => Promise.resolve().then(() => listStorageKeys(storage, prefix)),
    commit: (batch) => Promise.resolve().then(() => {
      for (const [key, value] of batch.set ?? []) storage.setItem(key, value);
      for (const key of batch.remove ?? []) storage.removeItem(key);
      if (batch.index) {
        storage.setItem(batch.index.key, batch.index.update(storage.getItem(batch.index.key)));
      }
    }),
    close: () => undefined,
  };
}

function memoryBackend(): SaveBackend {
  const data = new Map<string, string>();
  return {
    kind: "memory",
    get: (key) => Promise.resolve(data.get(key) ?? null),
    keys: (prefix) => Promise.resolve([...data.keys()].filter((key) => key.startsWith(prefix))),
    commit: (batch) => Promise.resolve().then(() => {
      for (const [key, value] of batch.set ?? []) data.set(key, value);
      for (const key of batch.remove ?? []) data.delete(key);
      if (batch.index) {
        data.set(batch.index.key, batch.index.update(data.get(batch.index.key) ?? null));
      }
    }),
    close: () => undefined,
  };
}

export function listStorageKeys(storage: Storage, prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

/** The browser's `localStorage`, or null when it is missing or throws on access/write (blocked cookies, quota 0). */
export function usableLocalStorage(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    const probe = "datacenter-tycoon:probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

/** Opens the localStorage fallback, or the in-memory last resort when that is unusable too. */
export function openFallbackBackend(): SaveBackend {
  const storage = usableLocalStorage();
  return storage ? localStorageBackend(storage) : memoryBackend();
}

/**
 * IndexedDB when it opens and answers a probe read; otherwise localStorage; otherwise memory. Never rejects: detecting the
 * best available store happens once, here.
 */
export async function openSaveBackend(probeKey: string): Promise<{ backend: SaveBackend; indexedDbError: unknown }> {
  const factory = globalThis.indexedDB as IDBFactory | undefined;
  if (!factory) {
    return { backend: openFallbackBackend(), indexedDbError: new Error("IndexedDB is not available") };
  }
  try {
    const backend = indexedDbBackend(await openDatabase(factory));
    try {
      await backend.get(probeKey);
    } catch (error) {
      backend.close();
      throw error;
    }
    return { backend, indexedDbError: null };
  } catch (error) {
    return { backend: openFallbackBackend(), indexedDbError: error };
  }
}
