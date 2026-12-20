/**
 * Where the live `Engine` is published for React components that live outside the R3F tree (HUD panels, label layer).
 * `SceneCanvas` registers the engine once it exists (`onEngine`); consumers subscribe instead of prop-drilling it.
 */
import type { Engine } from "../engine/engine";

let current: Engine | null = null;
const listeners = new Set<(engine: Engine | null) => void>();

export function setActiveEngine(engine: Engine | null): void {
  current = engine;
  for (const listener of [...listeners]) listener(engine);
}

export function getActiveEngine(): Engine | null {
  return current;
}

/** Subscribes to engine changes; an engine that already exists is delivered immediately. */
export function subscribeActiveEngine(listener: (engine: Engine | null) => void): () => void {
  listeners.add(listener);
  if (current) listener(current);
  return () => listeners.delete(listener);
}
