/**
 * Region lot grid tunables (see `sim/regionGrid.ts`, plan 057).
 *
 * Every region gets a grid of lots: some hold regional infrastructure, the rest are `buildable` and each hosts one
 * datacenter. Size and infrastructure counts are drawn per region from an independent seeded hash, so they are
 * deterministic per `(seed, regionId)`. Changing any value here changes the layout of every NEW game (and any grid
 * that has not been persisted yet); persisted saves keep the grid they already store.
 */

/** Inclusive bounds of the grid width, in lots. */
export const REGION_GRID_MIN_COLS = 6;
export const REGION_GRID_MAX_COLS = 9;

/** Inclusive bounds of the grid height, in lots. */
export const REGION_GRID_MIN_ROWS = 5;
export const REGION_GRID_MAX_ROWS = 7;

/** Inclusive `[min, max]` counts of each infrastructure kind per region. */
export const REGION_GRID_POWER_STATION_COUNT = { min: 1, max: 1 } as const;
export const REGION_GRID_NETWORK_SWITCH_COUNT = { min: 1, max: 2 } as const;
export const REGION_GRID_SUBSTATION_COUNT = { min: 1, max: 2 } as const;
export const REGION_GRID_COOLING_PLANT_COUNT = { min: 0, max: 1 } as const;

/**
 * Lower bound on `buildable` lots the generator guarantees. With the bounds above the smallest grid (6x5 = 30 lots)
 * minus the most infrastructure (6) leaves 24, so the guarantee holds by construction; `generateRegionGrid` asserts it.
 * Region power/staff pools normally bind before lots do (a garage is 60 kW, a region has 3.5-10 MW).
 */
export const REGION_GRID_MIN_BUILDABLE_LOTS = 16;

/**
 * Random jitter (in Manhattan lots) added to the "distance to the nearest already-placed infrastructure" score when
 * spreading infrastructure out. Larger values scatter more, smaller values make the layout more regular.
 */
export const REGION_GRID_INFRASTRUCTURE_SPREAD_JITTER = 1.5;
