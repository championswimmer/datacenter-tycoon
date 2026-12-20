/** Tiny event channel between the district scene (canvas) and its HUD panel (React): "open the build dialog". */
type BuildListener = (regionId: string) => void;

const listeners = new Set<BuildListener>();

export function requestBuildDatacenter(regionId: string): void {
  for (const listener of [...listeners]) listener(regionId);
}

export function onBuildDatacenterRequest(listener: BuildListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
