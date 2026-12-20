/** Tiny external store for the active hall overlay mode: the HUD switcher writes it, the hall scene and the HUD read it. */
import type { HallOverlayMode } from "./hallOverlayLegend";

let mode: HallOverlayMode = "none";
const listeners = new Set<() => void>();

export function getHallOverlayMode(): HallOverlayMode {
  return mode;
}

export function setHallOverlayMode(next: HallOverlayMode): void {
  if (next === mode) return;
  mode = next;
  for (const listener of listeners) listener();
}

export function subscribeHallOverlayMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
