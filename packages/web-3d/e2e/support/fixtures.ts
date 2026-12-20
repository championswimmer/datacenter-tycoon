/**
 * Deterministic game states for the browser tests. Rack-count fixtures come from the shared game-logic performance
 * fixtures (the same ones `npm run bench:tick` uses); the small "showcase" state is built from public commands only.
 */
import type { GameState } from "@datacenter-tycoon/game-logic";
import { PERFORMANCE_FIXTURE_PROFILES, createCustomPerformanceFixture } from "@datacenter-tycoon/game-logic/perf/fixtures";
import { paused } from "./saves.js";

/**
 * A hyperscale hall holds 8 × 25 = 200 slots; the perf fixtures need at least one free slot, so fleets are built from
 * 199-rack halls (as close to the heaviest hall scene as the fixture allows).
 */
export const RACKS_PER_HALL = 199;

export interface RackFixture {
  racks: number;
  state: GameState;
  /** Datacenter with the most racks (a full hall) and the region holding the most datacenters. */
  hallId: string;
  districtRegionId: string;
}

export function buildRackFixture(racks: number): RackFixture {
  const datacenters = Math.ceil(racks / RACKS_PER_HALL);
  const regionCount = Math.min(8, datacenters);
  const fixture = createCustomPerformanceFixture({
    ...PERFORMANCE_FIXTURE_PROFILES.stress,
    regionCount,
    datacentersPerRegion: Math.ceil(datacenters / regionCount),
    racksPerDatacenter: RACKS_PER_HALL,
    // No repairing racks at the start: the repair overlay is exercised by the visual specs, not the budgets.
    repairingRackFrequency: Number.POSITIVE_INFINITY,
  });
  const state = paused(fixture.state);
  const byRegion = new Map<string, number>();
  for (const dc of state.datacenters) byRegion.set(String(dc.regionId), (byRegion.get(String(dc.regionId)) ?? 0) + 1);
  const districtRegionId = [...byRegion.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const hall = [...state.datacenters].sort((a, b) => b.placements.length - a.placements.length)[0]!;
  return { racks, state, hallId: String(hall.id), districtRegionId };
}
