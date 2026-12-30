/**
 * HUD management panels (#144) and the hash bridge that lets the shared 2D components drive them.
 *
 * The shared components navigate with the 2D hash router (`TopBar`'s breach banner → `#/contracts`, `DatacenterList` →
 * `#/finances`, `DatacenterView` tabs → `#/dc/<id>/power`). In the 3D client those hashes open HUD panels over the
 * canvas instead of switching pages: `panelForHash` maps them, `useHashPanels` opens the panel and puts the scene route
 * back in the URL (the scene route hook ignores panel hashes, see `engine/routes.ts`).
 */
import { useEffect } from "react";
import { parseRoute, type Route } from "@datacenter-tycoon/web/router/hashRouter";
import { navigateToScene, parseSceneRoute, sceneRouteToHash } from "../engine/routes.js";
import type { SceneRoute } from "../engine/types.js";

export type HudPanel =
  | { kind: "datacenters" }
  | { kind: "contracts"; currentDatacenterId?: string }
  | { kind: "finances" }
  | { kind: "log" }
  /** Asset and licence credits (opened from the settings panel). */
  | { kind: "credits" }
  /** A datacenter's management page (the 2D RESOURCES / CONTRACTS tabs): staffing, upgrades, fabric, power. */
  | { kind: "dc"; dcId: string; tab: "power" | "contracts" };

export type HudPanelKind = HudPanel["kind"];

/** What a 2D-style route means in the 3D client. */
export type HashAction =
  | { type: "open"; panel: HudPanel }
  | { type: "scene"; route: SceneRoute }
  /** `#/dc/<id>/floor`: back to the 3D hall (closes the datacenter panel). */
  | { type: "close-dc" }
  | { type: "none" };

export function actionForRoute(route: Route): HashAction {
  switch (route.view) {
    case "contracts":
      return {
        type: "open",
        panel: {
          kind: "contracts",
          ...(route.currentDatacenterId ? { currentDatacenterId: route.currentDatacenterId } : {}),
        },
      };
    case "finances":
      return { type: "open", panel: { kind: "finances" } };
    case "log":
      return { type: "open", panel: { kind: "log" } };
    case "map":
      return { type: "scene", route: { scene: "world" } };
    case "dc":
      return route.tab === "floor" ? { type: "close-dc" } : { type: "open", panel: { kind: "dc", dcId: route.dcId, tab: route.tab } };
    default:
      return { type: "none" };
  }
}

export function panelForHash(hash: string): HashAction {
  return actionForRoute(parseRoute(hash));
}

export interface HashPanelHandlers {
  open(panel: HudPanel): void;
  closeDc(): void;
}

/** Listens to hash changes; applies the action and normalises the URL back to the scene route. */
export function useHashPanels(sceneRoute: SceneRoute, handlers: HashPanelHandlers): void {
  useEffect(() => {
    const apply = (): void => {
      const hash = window.location.hash;
      const action = panelForHash(hash);
      if (action.type === "none") return;
      if (action.type === "scene") {
        navigateToScene(action.route, { replace: true });
        return;
      }
      if (action.type === "open") handlers.open(action.panel);
      else handlers.closeDc();
      // `#/dc/<id>/<tab>` already names the hall (also when it is a deep link from another scene: `sceneRoute` is then
      // the *previous* scene and must not win); the other panel hashes are rewritten back to the current scene so
      // Back / reloads land in the scene.
      const target =
        action.type === "open" && action.panel.kind === "dc"
          ? { scene: "hall" as const, datacenterId: action.panel.dcId }
          : action.type === "open" &&
              action.panel.kind === "contracts" &&
              action.panel.currentDatacenterId
            ? { scene: "hall" as const, datacenterId: action.panel.currentDatacenterId }
          : action.type === "close-dc"
            ? parseSceneRoute(hash)
            : sceneRoute;
      if (window.location.hash !== sceneRouteToHash(target)) navigateToScene(target, { replace: true });
    };
    window.addEventListener("hashchange", apply);
    apply();
    return () => window.removeEventListener("hashchange", apply);
    // `handlers` are stable setState wrappers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneRoute.scene, (sceneRoute as { datacenterId?: string }).datacenterId, (sceneRoute as { regionId?: string }).regionId]);
}
