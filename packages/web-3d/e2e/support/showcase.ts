/**
 * The fixed game used by the visual-regression specs: seed 4242, one region with a garage, a warehouse and a hyperscale
 * campus, racks of every kind, a few days simulated so the overlays have values, and the clock paused (speed 0) so the
 * cosmetic animation clock (LED blink, traffic, workers) holds its pose.
 */
import { reduce, type GameState } from "@datacenter-tycoon/game-logic";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../../src/testing/gameStates.js";
import { paused } from "./saves.js";

export const SHOWCASE_REGION_INDEX = 0;
export const SHOWCASE_HALL_ID = "dc-warehouse";
/** The hyperscale campus is liquid-cooled from the start, so its hall shows the coolant pipes (60 racks, 140 capped slots). */
export const SHOWCASE_LIQUID_HALL_ID = "dc-hyperscale";

export function buildShowcase(): GameState {
  let state = createTestGame();
  const regionId = state.map.regions[SHOWCASE_REGION_INDEX]!.id;
  const plan: Array<[id: string, spec: string, racks: number]> = [
    ["dc-garage", "garage", 4],
    [SHOWCASE_HALL_ID, "warehouse", 26],
    [SHOWCASE_LIQUID_HALL_ID, "hyperscale", 60],
  ];
  const specs = ["C0", "M0", "S0", "G0", "C1", "S1"];
  let counter = 0;
  for (const [id, spec, racks] of plan) {
    state = buildDatacenter(state, id, spec, regionId);
    for (let i = 0; i < racks; i += 1) {
      state = placeRack(state, dcId(id), specs[(i + counter) % specs.length]!, `rack-${counter}`).state;
      counter += 1;
    }
  }
  for (let day = 0; day < 12; day += 1) state = reduce(state, { type: "Subtick" });
  return paused(state);
}
