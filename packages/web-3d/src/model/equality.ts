/**
 * Small structural-equality helpers used to keep `RenderModel` object identities stable between projections.
 * Render data is plain JSON (primitives, arrays, plain objects), so a hand-rolled deep compare is enough.
 */

export function plainDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!plainDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const key of aKeys) {
    if (!plainDeepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** Returns `previous` when it is structurally equal to `next`, otherwise `next`. */
export function reuseIfEqual<T>(previous: T | undefined, next: T): T {
  return previous !== undefined && plainDeepEqual(previous, next) ? previous : next;
}

/** True when both arrays have the same length and `===` elements. */
export function sameElements<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** True when both maps hold the same keys mapped to `===` values. */
export function sameMapEntries<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value || !b.has(key)) return false;
  }
  return true;
}
