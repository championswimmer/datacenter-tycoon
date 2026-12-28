/**
 * Tiny event channel between the district scene (canvas) and its HUD panel (React): "open the build dialog", optionally
 * for one specific lot (`Region.grid` lot id) the player picked, and "open a utility's region upgrades".
 */
import type { RegionUpgradeCategory } from "@datacenter-tycoon/game-logic";
type BuildListener = (regionId: string, lotId?: string) => void;

const listeners = new Set<BuildListener>();

export function requestBuildDatacenter(regionId: string, lotId?: string): void {
  for (const listener of [...listeners]) listener(regionId, lotId);
}

export function onBuildDatacenterRequest(listener: BuildListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type UtilityListener = (regionId: string, category: RegionUpgradeCategory) => void;

const utilityListeners = new Set<UtilityListener>();

/** "Open the region upgrades sold here": a tap on a power station, substation or network exchange. */
export function requestRegionUtility(regionId: string, category: RegionUpgradeCategory): void {
  for (const listener of [...utilityListeners]) listener(regionId, category);
}

export function onRegionUtilityRequest(listener: UtilityListener): () => void {
  utilityListeners.add(listener);
  return () => utilityListeners.delete(listener);
}
