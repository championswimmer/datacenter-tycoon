/**
 * Hash routes for the three scene scales (#96), consistent with the 2D client's `hashRouter.ts`:
 *
 *   #/world            → world map
 *   #/region/<id>      → city district of a region
 *   #/dc/<id>          → datacenter hall (the 2D `#/dc/<id>/<tab>` form is accepted and the tab ignored)
 *
 * Parsing of `dc` routes reuses the shared `parseRoute`, so both clients agree on what a datacenter deep link is.
 * Unknown or empty hashes resolve to the world. Navigation writes `location.hash`, so browser back/forward work.
 */
import { useSyncExternalStore } from "react";
import { parseRoute } from "@datacenter-tycoon/web/router/hashRouter";
import { sceneRouteKey, type SceneRoute } from "./types.js";

const WORLD: SceneRoute = { scene: "world" };

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parseSceneRoute(hash: string): SceneRoute {
  const path = hash.replace(/^#\/?/, "").replace(/^\//, "");
  const [first, second] = path.split("/").filter(Boolean);
  if (first === "region" && second) return { scene: "district", regionId: decode(second) };
  const shared = parseRoute(hash);
  if (shared.view === "dc") return { scene: "hall", datacenterId: decode(shared.dcId) };
  return WORLD;
}

/** Hashes the shared 2D components write that open HUD panels in 3D (#144) rather than change the scene. */
export function isPanelHash(hash: string): boolean {
  const view = parseRoute(hash).view;
  return view === "contracts" || view === "finances" || view === "log" || view === "map";
}

export function sceneRouteToHash(route: SceneRoute): string {
  switch (route.scene) {
    case "world":
      return "#/world";
    case "district":
      return `#/region/${encodeURIComponent(route.regionId)}`;
    case "hall":
      return `#/dc/${encodeURIComponent(route.datacenterId)}`;
  }
}

export { sceneRouteKey };

export interface KnownEntities {
  regionIds: ReadonlySet<string>;
  datacenterIds: ReadonlySet<string>;
}

/** Deep links to regions/datacenters that do not exist (stale links, another save) fall back to the world. */
export function validateSceneRoute(route: SceneRoute, known: KnownEntities): SceneRoute {
  if (route.scene === "district" && !known.regionIds.has(route.regionId)) return WORLD;
  if (route.scene === "hall" && !known.datacenterIds.has(route.datacenterId)) return WORLD;
  return route;
}

/** Pushes a history entry (so Back returns to the previous scene), or replaces the current one. */
export function navigateToScene(route: SceneRoute, options: { replace?: boolean } = {}): void {
  const hash = sceneRouteToHash(route);
  if (window.location.hash === hash) return;
  if (options.replace) {
    window.history.replaceState(window.history.state, "", hash);
    // `replaceState` fires no `hashchange`; notify subscribers ourselves.
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = hash.slice(1);
  }
}

// ── React hook ─────────────────────────────────────────────────────────────────

let cachedHash: string | null = null;
let cachedRoute: SceneRoute = WORLD;

function snapshot(): SceneRoute {
  const hash = window.location.hash;
  if (hash !== cachedHash) {
    cachedHash = hash;
    // `#/contracts`, `#/finances`, `#/log`, `#/map` come from the shared 2D components and open HUD panels (#144): the
    // scene must not move (the HUD rewrites the hash back to the scene route right after).
    if (isPanelHash(hash)) return cachedRoute;
    const next = parseSceneRoute(hash);
    // Keep object identity stable when the route did not actually change (e.g. `#/dc/x/power` → `#/dc/x/floor`).
    if (sceneRouteKey(next) !== sceneRouteKey(cachedRoute)) cachedRoute = next;
  }
  return cachedRoute;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** Current scene route, re-rendering on hash changes (back/forward, deep links, `navigateToScene`). */
export function useSceneRoute(): SceneRoute {
  return useSyncExternalStore(subscribe, snapshot, () => WORLD);
}
