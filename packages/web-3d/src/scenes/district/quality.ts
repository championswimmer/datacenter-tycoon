/**
 * The district's ambient-life quality setting (#133). `"low"` turns off traffic and steam entirely. This is a plain
 * module-level store with a subscribe hook so the quality tiers / settings UI (#153) can connect to it later, e.g.
 * `districtQuality.set(tier === "low" ? "low" : "normal")`.
 */
export type DistrictQuality = "low" | "normal";

type Listener = (quality: DistrictQuality) => void;

let current: DistrictQuality = "normal";
const listeners = new Set<Listener>();

export const districtQuality = {
  get(): DistrictQuality {
    return current;
  },
  set(next: DistrictQuality): void {
    if (next === current) return;
    current = next;
    for (const listener of [...listeners]) listener(next);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
