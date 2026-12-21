/**
 * Click / tap routing (#141): what a pick *does*, per scene. This replaces the select handlers that used to live inside
 * each scene module, so there is exactly one place that decides "click on a rack selects it, click on an empty slot opens
 * the rack picker, click on a campus enters its hall".
 */
import type { ScenePick } from "../engine/scenePick";
import type { SceneId, SceneRoute } from "../engine/types";
import type { InteractionState, InteractionStore } from "./interactionStore";

export interface PickActions {
  navigate(route: SceneRoute): void;
  /** Open the "build a datacenter here" dialog for a district, with the picked lot (`Region.grid` lot id) selected. */
  requestBuild(regionId: string, lotId?: string): void;
  /** World map: select (or clear, `null`) a region, which opens its `RegionPanel`. Without it a region pick enters the district. */
  selectRegion?(regionId: string | null): void;
}

export const NO_SLOT_NOTICE = "That datacenter has no free slot that can take this rack.";

export function routePick(
  pick: ScenePick | null,
  scene: SceneId,
  state: InteractionState,
  store: InteractionStore,
  actions: PickActions,
  /**
   * 1 = a plain click / tap (default), 2 = the second click of a double-click / double-tap on the *same* pick (checked by
   * the interaction controller). Only the world map acts on it today (it opens the region); every other scene treats a
   * double as one more plain click, so district / hall behave exactly as before.
   */
  clickCount: 1 | 2 = 1,
): void {
  if (scene === "hall") {
    if (!pick) return store.select(null);
    if (pick.kind === "rack") {
      const same = state.selection?.kind === "rack" && state.selection.rackId === pick.rackId;
      return store.select(same ? null : { kind: "rack", datacenterId: pick.datacenterId, rackId: pick.rackId, row: pick.row, position: pick.position });
    }
    if (pick.kind === "slot") return store.openPlacement(pick.datacenterId, pick.row, pick.position);
    return;
  }

  if (scene === "district") {
    if (!pick) return store.select(null);
    const move = state.move;
    if (move?.stage === "map") {
      if (pick.kind !== "datacenter") return;
      if (move.legalTargets.includes(pick.datacenterId)) return store.chooseMoveTarget(pick.datacenterId);
      return store.setNotice(NO_SLOT_NOTICE);
    }
    if (pick.kind === "datacenter") return actions.navigate({ scene: "hall", datacenterId: pick.datacenterId });
    if (pick.kind === "buildLot") return actions.requestBuild(pick.regionId, pick.lotId);
    // Infrastructure lots only show their label (hover, and on touch the tap keeps it up: see `InteractionController`).
    return;
  }

  // World: a double-click / double-tap on a region opens its district, the same navigation as the panel's "Enter" button
  // and the keyboard (the Selection list calls this without `selectRegion`, so Enter on a region opens it too).
  if (clickCount === 2 && pick?.kind === "region") return actions.navigate({ scene: "district", regionId: pick.regionId });
  // A single click: a region marker opens the region panel (build / enter from there); the open ocean clears the selection.
  if (actions.selectRegion) return actions.selectRegion(pick?.kind === "region" ? pick.regionId : null);
  if (pick?.kind === "region") actions.navigate({ scene: "district", regionId: pick.regionId });
}
