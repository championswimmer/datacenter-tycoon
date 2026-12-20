/** Test-only: a populated hall state built through public game-logic commands. */
import { reduce, type GameState } from "@datacenter-tycoon/game-logic";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../../testing/gameStates";

export const HALL_DC = dcId("dc-hall");

const SPECS = ["C0", "C1", "M1", "S1", "G1", "C2", "M2", "S2", "G2", "C3", "G3", "S0", "M0", "G0"];

export function createHallState(options: { racks?: number; staff?: number; repairing?: readonly number[]; spec?: string } = {}): GameState {
  const { racks = 14, staff = 3, repairing = [2, 5], spec = "warehouse" } = options;
  let state = buildDatacenter(createTestGame(), "dc-hall", spec);
  // Rotate through the specs, skipping any the datacenter's power budget cannot take (placement is canonical).
  let placed = 0;
  for (let attempt = 0; placed < racks && attempt < racks * 6; attempt += 1) {
    try {
      state = placeRack(state, HALL_DC, SPECS[attempt % SPECS.length]!, `hall-rack-${placed}`).state;
      placed += 1;
    } catch {
      // spec does not fit right now; try the next one
    }
  }
  if (placed < racks) throw new Error(`hall fixture: placed only ${placed} of ${racks} racks`);
  state = reduce(state, { type: "SetMaintenanceStaff", dcId: HALL_DC, maintenanceStaff: staff });
  return {
    ...state,
    datacenters: state.datacenters.map((dc) => ({
      ...dc,
      placements: dc.placements.map((placement, index) =>
        repairing.includes(index) ? { ...placement, health: "repairing" as const, repairProgressDays: 1 } : placement,
      ),
    })),
  };
}
