/**
 * The one way a rack gets placed by a UI (2D floor and 3D hall): legality from game-logic plus the cash check, then the
 * `PlaceRack` command and the click sound. No game rules live here; affordability is `cash >= capexCost`.
 */
import { useCallback } from "react";
import {
  RACK_CATALOG,
  canPlaceRack,
  rackPlacementBlocker,
  type Datacenter,
  type DatacenterId,
  type GridPosition,
  type Money,
  type RackPlacementBlocker,
  type RackPlacementId,
  type RackSpec,
  type RackSpecId,
} from "@datacenter-tycoon/game-logic";
import { playSound } from "../../audio/AudioEngine.js";
import type { GameStore } from "../../store/gameStore.js";
import { nextRackPlacementId } from "../../store/ids.js";
import { selectAudioEnabled, selectCash, selectDatacenter } from "../../store/selectors.js";
import { useGameStore } from "../../store/storeContext.js";

/** Everything that can stop a placement; `unavailable` means the datacenter or rack type no longer exists. */
export type PlacementProblem = RackPlacementBlocker | "insufficient_funds" | "unavailable";

export const FAILURE_MESSAGES: Readonly<Record<PlacementProblem, string>> = {
  slot_taken: "Slot is already occupied",
  out_of_bounds: "Outside grid bounds",
  no_free_slot: "No free slots in this datacenter",
  insufficient_power: "DC power cap exceeded",
  insufficient_cooling: "DC cooling cap exceeded",
  insufficient_bandwidth: "DC bandwidth cap exceeded",
  cooling_type_mismatch: "Tier 3 requires liquid cooling",
  insufficient_funds: "Not enough cash",
  unavailable: "That rack can no longer be placed here",
};

export type PlacementCheck = { ok: true } | { ok: false; reason: PlacementProblem; message: string };

export interface PlaceRackRequest {
  dcId: DatacenterId;
  specId: RackSpecId;
  row: number;
  position: number;
}

export type PlaceRackResult =
  | { ok: true; placementId: RackPlacementId }
  | { ok: false; reason: PlacementProblem; message: string };

function failure(reason: PlacementProblem): { ok: false; reason: PlacementProblem; message: string } {
  return { ok: false, reason, message: FAILURE_MESSAGES[reason] };
}

/** Would this rack go into this slot right now? Slot legality first, then cash. */
export function checkRackPlacement(
  datacenter: Datacenter,
  spec: RackSpec,
  position: GridPosition,
  cash: Money,
): PlacementCheck {
  const legality = canPlaceRack(datacenter, spec, position);
  if (!legality.ok) return failure(legality.reason);
  return cash >= spec.capexCost ? { ok: true } : failure("insufficient_funds");
}

/**
 * Why this rack type cannot be built anywhere in the datacenter right now: the datacenter's blocker (if any) first,
 * then cash. Empty means it can be armed.
 */
export function rackBuildBlocks(datacenter: Datacenter, spec: RackSpec, cash: Money): PlacementProblem[] {
  const blocks: PlacementProblem[] = [];
  const blocker = rackPlacementBlocker(datacenter, spec);
  if (blocker) blocks.push(blocker);
  if (cash < spec.capexCost) blocks.push("insufficient_funds");
  return blocks;
}

/**
 * Place one rack, validating against the store's state at the moment of the call (not a render snapshot), so two quick
 * clicks can neither double place nor make the reducer throw.
 */
export function placeRack(
  store: Pick<GameStore, "getState" | "dispatch">,
  { dcId, specId, row, position }: PlaceRackRequest,
): PlaceRackResult {
  const state = store.getState();
  const datacenter = selectDatacenter(state, dcId);
  const spec = RACK_CATALOG[specId];
  if (!datacenter || !spec) return failure("unavailable");

  const check = checkRackPlacement(datacenter, spec, { row, position }, selectCash(state));
  if (!check.ok) return check;

  const placementId = nextRackPlacementId();
  store.dispatch({ type: "PlaceRack", dcId, specId, row, position, placementId });
  playSound("click", !selectAudioEnabled(state));
  return { ok: true, placementId };
}

/** `placeRack` bound to the store of the surrounding `StoreProvider`. The function identity is stable. */
export function usePlaceRack(): (request: PlaceRackRequest) => PlaceRackResult {
  const store = useGameStore();
  return useCallback((request: PlaceRackRequest) => placeRack(store, request), [store]);
}
