/**
 * One-time move of `datacenter-tycoon:save-v1*` saves from localStorage into the primary (IndexedDB) store (#50).
 *
 * Safe to interrupt and to run twice, and from two tabs at once:
 *  1. each save is copied, then READ BACK and compared with the original;
 *  2. the merged index is written (merged inside the same transaction as the stored one, so a save another tab wrote in
 *     the meantime survives) and read back;
 *  3. only then are the verified localStorage copies deleted.
 * A tab closed between 1 and 3 leaves the localStorage copies in place, and the next load verifies and finishes the job.
 * Anything that cannot be verified (or cannot be parsed) is left in localStorage untouched.
 */
import { listStorageKeys, type SaveBackend } from "./saveBackend.js";

export const SAVE_PREFIX = "datacenter-tycoon:save-v1";
export const SAVE_INDEX_KEY = "datacenter-tycoon:save-index";

/** The fields of a save index entry the migration needs; `persist.ts` owns the full type. */
export interface MigratableSaveInfo {
  gameId: string;
  updatedAt: number;
}

export interface MigrationOptions<Info extends MigratableSaveInfo> {
  backend: SaveBackend;
  storage: Storage;
  saveKeyFor: (gameId: string) => string;
  parseIndex: (raw: string | null) => Info[];
  /** Index entry for a save that is not listed in the localStorage index (an orphan or the pre-index legacy key), or null if unreadable. */
  describeSave: (raw: string) => Info | null;
}

export interface MigrationResult {
  /** Saves now verified in the primary store and removed from localStorage. */
  migrated: number;
  /** localStorage entries left in place (unverifiable or unreadable); retried on the next load. */
  skipped: number;
}

function isSaveKey(key: string): boolean {
  return key === SAVE_PREFIX || key.startsWith(`${SAVE_PREFIX}:`);
}

export function mergeSaveIndexes<Info extends MigratableSaveInfo>(...indexes: ReadonlyArray<ReadonlyArray<Info>>): Info[] {
  const byId = new Map<string, Info>();
  for (const index of indexes) {
    for (const entry of index) {
      const existing = byId.get(entry.gameId);
      if (!existing || entry.updatedAt > existing.updatedAt) byId.set(entry.gameId, entry);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function migrateLocalStorageSaves<Info extends MigratableSaveInfo>(
  options: MigrationOptions<Info>,
): Promise<MigrationResult> {
  const { backend, storage, saveKeyFor, parseIndex, describeSave } = options;
  if (backend.kind !== "indexeddb") return { migrated: 0, skipped: 0 };

  const legacyKeys = listStorageKeys(storage, SAVE_PREFIX).filter(isSaveKey);
  const hasIndex = storage.getItem(SAVE_INDEX_KEY) !== null;
  if (legacyKeys.length === 0 && !hasIndex) return { migrated: 0, skipped: 0 };

  const localIndex = parseIndex(storage.getItem(SAVE_INDEX_KEY));
  const localInfoById = new Map(localIndex.map((entry) => [entry.gameId, entry]));
  const storedIndex = parseIndex(await backend.get(SAVE_INDEX_KEY));
  const storedInfoById = new Map(storedIndex.map((entry) => [entry.gameId, entry]));

  const verifiedKeys: string[] = [];
  const verifiedEntries: Info[] = [];
  let skipped = 0;

  for (const legacyKey of legacyKeys) {
    const raw = storage.getItem(legacyKey);
    if (raw === null) continue;

    // The listed key `save-v1:<gameId>` names its game; the bare pre-index key and unlisted keys are described by content.
    let info: Info | null = null;
    if (legacyKey.startsWith(`${SAVE_PREFIX}:`)) {
      info = localInfoById.get(legacyKey.slice(SAVE_PREFIX.length + 1)) ?? null;
    }
    if (!info) info = describeSave(raw);
    if (!info) {
      skipped += 1;
      continue;
    }

    const targetKey = saveKeyFor(info.gameId);
    const stored = await backend.get(targetKey);
    const storedInfo = storedInfoById.get(info.gameId);
    // The primary store wins when it holds a different, at-least-as-new copy (a run saved after an earlier partial migration).
    const keepStored = stored !== null && stored !== raw && storedInfo !== undefined && storedInfo.updatedAt >= info.updatedAt;
    if (!keepStored && stored !== raw) {
      await backend.commit({ set: [[targetKey, raw]] });
    }
    if (!keepStored && (await backend.get(targetKey)) !== raw) {
      skipped += 1;
      continue;
    }
    verifiedKeys.push(legacyKey);
    // A kept stored copy brings its own index entry; only a copied save adds the local one.
    if (!keepStored) verifiedEntries.push(info);
  }

  // Index: merged with whatever is stored *inside* the write, so a concurrent tab's save is never dropped.
  await backend.commit({
    index: {
      key: SAVE_INDEX_KEY,
      update: (current) => JSON.stringify(mergeSaveIndexes(parseIndex(current), verifiedEntries)),
    },
  });
  const listed = new Set(parseIndex(await backend.get(SAVE_INDEX_KEY)).map((entry) => entry.gameId));
  if (verifiedEntries.some((entry) => !listed.has(entry.gameId))) {
    return { migrated: 0, skipped: skipped + verifiedKeys.length };
  }

  for (const key of verifiedKeys) storage.removeItem(key);
  // The old index goes only when nothing is left that it still describes.
  if (skipped === 0) storage.removeItem(SAVE_INDEX_KEY);
  return { migrated: verifiedKeys.length, skipped };
}
