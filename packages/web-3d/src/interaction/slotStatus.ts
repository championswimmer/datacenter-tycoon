/**
 * "May the armed rack go into this slot right now?" for the ghost. The answer is the shared `checkRackPlacement` (game-logic
 * legality plus cash), the same check a click runs. The highlight plan asks every rendered frame, and the legality check
 * walks the datacenter's racks, so the last answer is kept until the game state or the question changes.
 */
import { RACK_CATALOG, type DatacenterId, type RackSpecId } from "@datacenter-tycoon/game-logic";
import type { GameStore } from "@datacenter-tycoon/web/store/gameStore";
import { selectCash, selectDatacenter } from "@datacenter-tycoon/web/store/selectors";
import { checkRackPlacement } from "@datacenter-tycoon/web/ui/floor/placeRack";

/** `taken`: a rack stands there (draw no ghost). `illegal`: the slot is free but the rack may not go in. */
export type SlotStatus = "ok" | "illegal" | "taken";

export type SlotStatusCheck = (datacenterId: string, specId: RackSpecId, row: number, position: number) => SlotStatus;

export function createSlotStatusCheck(store: Pick<GameStore, "getState">): SlotStatusCheck {
  let lastState: unknown;
  let lastKey = "";
  let lastStatus: SlotStatus = "illegal";
  return (datacenterId, specId, row, position) => {
    const state = store.getState();
    const key = `${datacenterId}:${specId}:${row}:${position}`;
    if (state === lastState && key === lastKey) return lastStatus;
    lastState = state;
    lastKey = key;
    const datacenter = selectDatacenter(state, datacenterId as DatacenterId);
    const spec = RACK_CATALOG[specId];
    if (!datacenter || !spec) return (lastStatus = "illegal");
    const check = checkRackPlacement(datacenter, spec, { row, position }, selectCash(state));
    lastStatus = check.ok ? "ok" : check.reason === "slot_taken" ? "taken" : "illegal";
    return lastStatus;
  };
}
