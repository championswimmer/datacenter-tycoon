/**
 * Slot legality for placing a rack (#142). The rules are `canPlaceRack` in game-logic — the same call the 2D `RackPicker`
 * makes — so the 3D client can never disagree with the 2D flow. This module only adds the affordability check (also what
 * `RackPicker` does) and a human message for each failure reason.
 */
import { canPlaceRack, type Datacenter, type GridPosition, type PlacementFailureReason, type RackSpec } from "@datacenter-tycoon/game-logic";

export const PLACEMENT_MESSAGES: Readonly<Record<PlacementFailureReason, string>> = {
  slot_taken: "Slot is already occupied",
  out_of_bounds: "Outside grid bounds",
  insufficient_power: "DC power cap exceeded",
  insufficient_cooling: "DC cooling cap exceeded",
  insufficient_bandwidth: "DC bandwidth cap exceeded",
  cooling_type_mismatch: "Tier 3 requires liquid cooling",
};

export type SlotLegality =
  | { ok: true; affordable: true }
  | { ok: false; reason: PlacementFailureReason | "insufficient_funds"; message: string; affordable: boolean };

export function slotLegality(datacenter: Datacenter, spec: RackSpec, slot: GridPosition, cash: number): SlotLegality {
  const result = canPlaceRack(datacenter, spec, slot);
  if (!result.ok) return { ok: false, reason: result.reason, message: PLACEMENT_MESSAGES[result.reason], affordable: cash >= spec.capexCost };
  if (cash < spec.capexCost) return { ok: false, reason: "insufficient_funds", message: "Not enough cash", affordable: false };
  return { ok: true, affordable: true };
}
