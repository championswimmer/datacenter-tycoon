/**
 * Small deterministic integer hash for cosmetic, client-only randomness (placeholder layout, later district
 * generation). Never feeds gameplay state.
 */
export function hash32(...values: number[]): number {
  let h = 0x811c9dc5;
  for (const value of values) {
    h ^= value | 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

/** Hash to a float in [0, 1). */
export function hash01(...values: number[]): number {
  return hash32(...values) / 0x1_0000_0000;
}
