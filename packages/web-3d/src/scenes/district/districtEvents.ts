/**
 * Tiny event channel between the district scene (canvas) and its HUD panel (React): "open the build dialog", optionally
 * for one specific lot (`Region.grid` lot id) the player picked.
 */
type BuildListener = (regionId: string, lotId?: string) => void;

const listeners = new Set<BuildListener>();

export function requestBuildDatacenter(regionId: string, lotId?: string): void {
  for (const listener of [...listeners]) listener(regionId, lotId);
}

export function onBuildDatacenterRequest(listener: BuildListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
