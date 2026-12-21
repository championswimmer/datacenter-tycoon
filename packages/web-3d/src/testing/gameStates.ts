/**
 * Test helpers that build `GameState`s exclusively through public game-logic APIs (`newGame` + `reduce`).
 * Used by the model, sync and leak-guard tests; never imported by app code.
 */
import {
  DATACENTER_CATALOG,
  RACK_CATALOG,
  canPlaceRack,
  newGame,
  reduce,
  type Action,
  type Datacenter,
  type DatacenterId,
  type DatacenterSpecId,
  type GameId,
  type GameState,
  type RackPlacementId,
  type RackSpecId,
  type RegionId,
} from "@datacenter-tycoon/game-logic";
import { projectRenderModel } from "../model/index.js";

export const TEST_SEED = 4242;

export function dcId(value: string): DatacenterId {
  return value as DatacenterId;
}

export function rackId(value: string): RackPlacementId {
  return value as RackPlacementId;
}

export function rackSpecId(value: string): RackSpecId {
  return value as RackSpecId;
}

export function createTestGame(seed = TEST_SEED, startingCash = 5_000_000_000): GameState {
  return newGame(seed, { gameId: "test-game" as GameId, startingCash });
}

export function buildDatacenter(
  state: GameState,
  id: string,
  specId: string = "warehouse",
  regionId?: RegionId,
  lotId?: string,
): GameState {
  const region = regionId ?? state.map.regions[0]!.id;
  return reduce(state, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG[specId]!.id as DatacenterSpecId,
    dcId: dcId(id),
    regionId: region,
    // Without a lotId game logic auto-picks the lot nearest the power station (omit the key, never send `undefined`).
    ...(lotId ? { lotId } : {}),
  });
}

/** The lot grid of a region as the district scene gets it (`RenderRegion.grid`), for a fresh game of `seed`. */
export function regionGridFor(seed: number, regionId: string) {
  const region = projectRenderModel(createTestGame(seed)).regions.get(regionId as RegionId);
  if (!region) throw new Error(`Test helper: unknown region ${regionId}`);
  return region.grid;
}

function findDatacenter(state: GameState, id: DatacenterId): Datacenter {
  const datacenter = state.datacenters.find((candidate) => candidate.id === id);
  if (!datacenter) throw new Error(`Test helper: unknown datacenter ${id}`);
  return datacenter;
}

/** First free slot (row-major) the canonical `canPlaceRack` accepts, or `null` when the datacenter is full. */
export function findFreeSlot(
  state: GameState,
  id: DatacenterId,
  specId: string,
): { row: number; position: number } | null {
  const datacenter = findDatacenter(state, id);
  const spec = RACK_CATALOG[specId]!;
  for (let row = 0; row < datacenter.spec.rows; row += 1) {
    for (let position = 0; position < datacenter.spec.positionsPerRow; position += 1) {
      if (canPlaceRack(datacenter, spec, { row, position }).ok) return { row, position };
    }
  }
  return null;
}

/** Places a rack in the first legal slot. Returns the next state and the new rack's id. */
export function placeRack(
  state: GameState,
  id: DatacenterId,
  specId: string,
  placementId: string,
): { state: GameState; rackId: RackPlacementId } {
  const slot = findFreeSlot(state, id, specId);
  if (!slot) throw new Error(`Test helper: no free slot in ${id} for ${specId}`);
  const action: Action = {
    type: "PlaceRack",
    dcId: id,
    specId: rackSpecId(specId),
    row: slot.row,
    position: slot.position,
    placementId: rackId(placementId),
  };
  return { state: reduce(state, action), rackId: rackId(placementId) };
}

/** Upgrades a datacenter's cooling track through each node (`air` → `hybrid` → `liquid`) up to `target`, via the canonical reducer. */
export function upgradeCooling(state: GameState, id: DatacenterId, target: "hybrid" | "liquid"): GameState {
  const nodes = target === "hybrid" ? ["hybrid"] : ["hybrid", "liquid"];
  let next = state;
  for (const targetNodeId of nodes) {
    const current = findDatacenter(next, id).upgrades?.currentNodeByTrack.cooling;
    if (current === targetNodeId || current === "liquid") continue;
    next = reduce(next, { type: "UpgradeDatacenter", dcId: id, trackId: "cooling", targetNodeId });
  }
  return next;
}

export function removeRack(state: GameState, id: DatacenterId, placementId: RackPlacementId): GameState {
  return reduce(state, { type: "RemoveRack", dcId: id, placementId });
}

/** A game with `datacenters` warehouses in distinct regions (where possible), each filled with `racksEach` racks. */
export function createPopulatedGame(options: {
  datacenters: number;
  racksEach: number;
  specIds?: readonly string[];
  dcSpec?: string;
}): GameState {
  const { datacenters, racksEach, specIds = ["C0", "M0", "S0", "G0"], dcSpec = "warehouse" } = options;
  let state = createTestGame();
  let counter = 0;
  for (let d = 0; d < datacenters; d += 1) {
    const region = state.map.regions[d % state.map.regions.length]!.id;
    state = buildDatacenter(state, `dc-${d}`, dcSpec, region);
    for (let r = 0; r < racksEach; r += 1) {
      const specId = specIds[(d + r) % specIds.length]!;
      const placed = placeRack(state, dcId(`dc-${d}`), specId, `rack-${counter}`);
      state = placed.state;
      counter += 1;
    }
  }
  return state;
}
