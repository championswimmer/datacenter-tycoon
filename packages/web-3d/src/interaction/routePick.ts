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
  /** Open the "build a datacenter here" dialog for a district. */
  requestBuild(regionId: string): void;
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
    if (pick.kind === "buildLot") return actions.requestBuild(pick.regionId);
    return;
  }

  // World: a region marker opens the region panel (build / enter from there); the open ocean clears the selection.
  if (actions.selectRegion) return actions.selectRegion(pick?.kind === "region" ? pick.regionId : null);
  if (pick?.kind === "region") actions.navigate({ scene: "district", regionId: pick.regionId });
}
