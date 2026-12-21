/**
 * RenderModel projection (#98): `GameState` → id-keyed render data.
 *
 * Rules:
 * - Pure. `prev` is only an optimisation hint: `projectRenderModel(s, prev)` is structurally equal to
 *   `projectRenderModel(s)` (tested), but keeps object identities of unchanged entities. Pass the model returned by
 *   the previous projection of the same game; any other `prev` (stale, another game) still yields correct values.
 * - Every gameplay-derived number is read through `@datacenter-tycoon/game-logic` queries / canonical resolvers.
 *   There are no `datacenter.spec.*` capacity reads: infrastructure comes from the infrastructure/upgrade views.
 * - Memoisation granularity: the sim spreads a fresh `Datacenter` + `placements` array on every subtick but keeps
 *   unchanged `RackPlacement` objects, so datacenter memos compare placements element-wise (`===`) instead of the
 *   datacenter reference. The expensive rack activity allocation is additionally keyed only by what it depends on
 *   (placement order/spec/repairing flag and the assigned contract demand), so a repair advancing by one day does
 *   not re-run it.
 */
import {
  DATACENTER_CATALOG,
  RACK_CATALOG,
  buildAssignedDemandByDatacenter,
  contractsFromState,
  datacenterRackActivityView,
  datacenterUsage,
  regionIdsForContractAffinity,
  regionLotViews,
  regionStaffRemaining,
  selectLiveContracts,
  selectDatacenterMaintenanceStaffingViewFromState,
  summarizeAllRegionFabricViewsFromState,
  summarizeDatacenterRackMaintenanceViewsFromState,
  summarizeDatacenterUpgradeViewFromState,
  summarizeRackActivity,
  type ContractRegionAffinityKey,
  type ContractRequirements,
  type Datacenter,
  type DatacenterId,
  type DatacenterRackMaintenanceStatusView,
  type DatacenterUpgradeProgress,
  type DatacenterUpgradeTrackId,
  type DatacenterUpgradeView,
  type Difficulty,
  type GameState,
  type RackActivityView,
  type RackPlacement,
  type RackPlacementId,
  type RackPowerSummary,
  type RackTier,
  type Region,
  type RegionGrid,
  type RegionId,
} from "@datacenter-tycoon/game-logic";
import { reuseIfEqual, sameElements, sameMapEntries } from "./equality.js";
import type {
  DatacenterOverlayValues,
  RackOverlayValues,
  RegionOverlayValues,
  RenderBuilding,
  RenderDatacenter,
  RenderDatacenterStaffing,
  RenderModel,
  RenderOverlays,
  RenderRack,
  RenderRegion,
  RenderRegionGrid,
  RenderUpgradeTrack,
} from "./types.js";

const AFFINITY_KEYS: readonly ContractRegionAffinityKey[] = ["usa", "eu", "asia"];
const EMPTY_DEMAND: ContractRequirements = { vCpu: 0, ramGb: 0, storageTb: 0, gpuFlops: 0 };

// ── Static, catalogue-derived normalisation constants ────────────────────────

interface RackNormalisers {
  maxPowerDrawKw: number;
  maxHeatBtuPerHr: number;
  maxBandwidthGbps: number;
}

let rackNormalisers: RackNormalisers | undefined;

function getRackNormalisers(): RackNormalisers {
  if (!rackNormalisers) {
    const specs = Object.values(RACK_CATALOG);
    rackNormalisers = {
      maxPowerDrawKw: Math.max(1, ...specs.map((spec) => spec.powerDrawKw)),
      maxHeatBtuPerHr: Math.max(1, ...specs.map((spec) => spec.heatOutputBtuPerHr)),
      maxBandwidthGbps: Math.max(1, ...specs.map((spec) => spec.bandwidthGbps)),
    };
  }
  return rackNormalisers;
}

function slotCount(spec: { rows: number; positionsPerRow: number }): number {
  return spec.rows * spec.positionsPerRow;
}

/** Size-class ordinal of a datacenter spec: its rank by floor-slot count among the catalogue specs. */
export function datacenterTier(spec: { rows: number; positionsPerRow: number }): number {
  const slots = slotCount(spec);
  let smaller = 0;
  const seen = new Set<number>();
  for (const candidate of Object.values(DATACENTER_CATALOG)) {
    const candidateSlots = slotCount(candidate);
    if (candidateSlots < slots && !seen.has(candidateSlots)) {
      seen.add(candidateSlots);
      smaller += 1;
    }
  }
  return smaller;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

// ── Memo bookkeeping (attached to RenderDatacenter objects, so no global state leaks between games) ──

interface DatacenterMemo {
  placements: readonly RackPlacement[];
  spec: Datacenter["spec"];
  upgrades: DatacenterUpgradeProgress | undefined;
  maintenanceStaff: number;
  name: string;
  regionId: RegionId;
  lotId: string;
  region: Region;
  regionalStaffRemaining: number;
  tick: number;
  difficulty: Difficulty;
  demand: ContractRequirements;
  fabricConnected: boolean;
  fabricEligible: boolean;
  /** Rack activity depends on less than the full key above; keep it so repair progress alone does not redo it. */
  activities: readonly RackActivityView[];
  racks: readonly RenderRack[];
  /** Lazily built id index over `racks`; only needed when a rack of this datacenter is rebuilt. */
  rackById?: Map<RackPlacementId, RenderRack>;
}

/** What a cached `RenderRack` was derived from besides its placement object. */
interface RackCacheEntry {
  rack: RenderRack;
  datacenterId: DatacenterId;
  positionsPerRow: number;
  tick: number;
  difficulty: Difficulty;
}

const datacenterMemos = new WeakMap<RenderDatacenter, DatacenterMemo>();
const rackOverlayCache = new WeakMap<RenderRack, RackOverlayValues>();
/** Sim placements are immutable and shared between subticks, so a placement object is a perfect cache key. */
const rackCache = new WeakMap<RackPlacement, RackCacheEntry>();

function rackByIdOf(memo: DatacenterMemo): Map<RackPlacementId, RenderRack> {
  if (!memo.rackById) {
    memo.rackById = new Map(memo.racks.map((rack) => [rack.id, rack]));
  }
  return memo.rackById;
}

function rackEquals(a: RenderRack, b: RenderRack): boolean {
  return (
    a.id === b.id &&
    a.datacenterId === b.datacenterId &&
    a.specId === b.specId &&
    a.kind === b.kind &&
    a.tier === b.tier &&
    a.slot.row === b.slot.row &&
    a.slot.position === b.slot.position &&
    a.slot.index === b.slot.index &&
    a.status === b.status &&
    a.health === b.health &&
    a.installedAtTick === b.installedAtTick &&
    a.ageMonths === b.ageMonths &&
    a.repairCompletionPercent === b.repairCompletionPercent &&
    a.failureProbability === b.failureProbability &&
    a.reservedPowerKw === b.reservedPowerKw &&
    a.billedPowerKw === b.billedPowerKw &&
    a.powerDrawKw === b.powerDrawKw &&
    a.heatOutputBtuPerHr === b.heatOutputBtuPerHr &&
    a.bandwidthGbps === b.bandwidthGbps
  );
}

/** Activity views aligned to `placements` (the allocation normally keeps placement order; fall back to an id map). */
export function alignActivities(
  placements: readonly RackPlacement[],
  activities: readonly RackActivityView[],
): readonly RackActivityView[] {
  let aligned = activities.length === placements.length;
  for (let i = 0; aligned && i < placements.length; i += 1) {
    if (activities[i]!.placementId !== placements[i]!.id) aligned = false;
  }
  if (aligned) return activities;
  const byId = new Map(activities.map((activity) => [activity.placementId, activity]));
  return placements.map((placement) => byId.get(placement.id)!);
}

function sameDemand(a: ContractRequirements, b: ContractRequirements): boolean {
  return a.vCpu === b.vCpu && a.ramGb === b.ramGb && a.storageTb === b.storageTb && a.gpuFlops === b.gpuFlops;
}

function activityInputsEqual(a: readonly RackPlacement[], b: readonly RackPlacement[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left === right) continue;
    if (
      left.id !== right.id ||
      left.specId !== right.specId ||
      left.kind !== right.kind ||
      (left.health === "healthy") !== (right.health === "healthy")
    ) {
      return false;
    }
  }
  return true;
}

// ── Racks ────────────────────────────────────────────────────────────────────

function lookupRackSpec(specId: string) {
  return RACK_CATALOG[specId];
}

function buildRack(
  datacenter: Datacenter,
  placement: RackPlacement,
  activity: RackActivityView,
  maintenance: DatacenterRackMaintenanceStatusView,
): RenderRack {
  const spec = lookupRackSpec(placement.specId);
  return {
    id: placement.id,
    datacenterId: datacenter.id,
    specId: placement.specId,
    kind: placement.kind,
    tier: (spec?.tier ?? 0) as RackTier,
    slot: {
      row: placement.row,
      position: placement.position,
      index: placement.row * datacenter.spec.positionsPerRow + placement.position,
    },
    status: activity.status,
    health: placement.health,
    installedAtTick: placement.installedAtTick,
    ageMonths: maintenance.ageMonths,
    repairCompletionPercent: maintenance.repairCompletionPercent,
    failureProbability: maintenance.failureProbability,
    reservedPowerKw: activity.reservedPowerKw,
    billedPowerKw: activity.billedPowerKw,
    powerDrawKw: spec?.powerDrawKw ?? 0,
    heatOutputBtuPerHr: spec?.heatOutputBtuPerHr ?? 0,
    bandwidthGbps: spec?.bandwidthGbps ?? 0,
  };
}

/** Normalised overlay intensities (0–1) for one rack. Cached per rack object, so unchanged racks cost nothing. */
export function rackOverlayValues(rack: RenderRack): RackOverlayValues {
  const cached = rackOverlayCache.get(rack);
  if (cached) return cached;
  const normalisers = getRackNormalisers();
  const activityShare = ratio(rack.billedPowerKw, rack.reservedPowerKw);
  const values: RackOverlayValues = {
    power: clamp01(rack.billedPowerKw / normalisers.maxPowerDrawKw),
    thermal: clamp01((rack.heatOutputBtuPerHr / normalisers.maxHeatBtuPerHr) * activityShare),
    network: clamp01(rack.bandwidthGbps / normalisers.maxBandwidthGbps),
    health: rack.health === "repairing" ? 0 : clamp01(1 - rack.failureProbability),
  };
  rackOverlayCache.set(rack, values);
  return values;
}

// ── Datacenters ──────────────────────────────────────────────────────────────

function toUpgradeTracks(view: DatacenterUpgradeView): Partial<Record<DatacenterUpgradeTrackId, RenderUpgradeTrack>> {
  const tracks: Partial<Record<DatacenterUpgradeTrackId, RenderUpgradeTrack>> = {};
  for (const track of view.tracks) {
    tracks[track.trackId] = {
      trackId: track.trackId,
      label: track.label,
      nodeId: track.currentNode.id,
      nodeLabel: track.currentNode.label,
      level: track.currentNodeIndex,
      totalLevels: track.totalNodes,
      maxed: track.maxed,
    };
  }
  return tracks;
}

interface DatacenterProjection {
  datacenter: RenderDatacenter;
  racks: readonly RenderRack[];
  /** Racks of `prev` that no longer exist in this datacenter (removed, or moved to another datacenter). */
  removedRacks: readonly RenderRack[];
}

interface ProjectionContext {
  state: GameState;
  regionById: ReadonlyMap<RegionId, Region>;
  demandByDatacenter: ReadonlyMap<DatacenterId, ContractRequirements>;
  regionalStaffRemaining: ReadonlyMap<RegionId, number>;
  fabricByDatacenter: ReadonlyMap<DatacenterId, { connected: boolean; eligible: boolean }>;
  prev: RenderModel | undefined;
}

function projectDatacenter(context: ProjectionContext, datacenter: Datacenter): DatacenterProjection {
  const { state, prev } = context;
  const region = context.regionById.get(datacenter.regionId);
  if (!region) {
    throw new Error(`Unknown region ${datacenter.regionId} for datacenter ${datacenter.id}`);
  }
  const demand = context.demandByDatacenter.get(datacenter.id) ?? EMPTY_DEMAND;
  const regionalStaff = context.regionalStaffRemaining.get(datacenter.regionId) ?? 0;
  const fabric = context.fabricByDatacenter.get(datacenter.id) ?? { connected: false, eligible: false };

  const previousDatacenter = prev?.datacenters.get(datacenter.id);
  const previousRacksArray = prev?.racksByDatacenter.get(datacenter.id);
  const memoCandidate = previousDatacenter ? datacenterMemos.get(previousDatacenter) : undefined;
  // Only trust a memo that describes exactly the racks `prev` holds (guards against a stale or foreign `prev`).
  const previousMemo = memoCandidate && memoCandidate.racks === previousRacksArray ? memoCandidate : undefined;

  if (
    previousDatacenter &&
    previousMemo &&
    previousMemo.spec === datacenter.spec &&
    previousMemo.upgrades === datacenter.upgrades &&
    previousMemo.maintenanceStaff === datacenter.maintenanceStaff &&
    previousMemo.name === datacenter.name &&
    previousMemo.regionId === datacenter.regionId &&
    previousMemo.lotId === datacenter.lotId &&
    previousMemo.region === region &&
    previousMemo.regionalStaffRemaining === regionalStaff &&
    previousMemo.tick === state.tick &&
    previousMemo.difficulty === state.difficulty &&
    previousMemo.fabricConnected === fabric.connected &&
    previousMemo.fabricEligible === fabric.eligible &&
    sameDemand(previousMemo.demand, demand) &&
    sameElements(previousMemo.placements, datacenter.placements)
  ) {
    return { datacenter: previousDatacenter, racks: previousMemo.racks, removedRacks: [] };
  }

  const activities =
    previousMemo &&
    previousMemo.spec === datacenter.spec &&
    sameDemand(previousMemo.demand, demand) &&
    activityInputsEqual(previousMemo.placements, datacenter.placements)
      ? previousMemo.activities
      : datacenterRackActivityView(datacenter, demand);
  const power: RackPowerSummary = summarizeRackActivity(activities);

  // Racks: reuse the cached object whenever the placement is the same sim object and nothing it depends on moved.
  // Only racks that miss the cache (a repair progressed, a rack was added, the month rolled over, …) are rebuilt, and
  // the maintenance views they need are computed lazily, once per datacenter.
  const alignedActivities = alignActivities(datacenter.placements, activities);
  const positionsPerRow = datacenter.spec.positionsPerRow;
  let maintenanceById: Map<RackPlacementId, DatacenterRackMaintenanceStatusView> | undefined;
  let previousById: Map<RackPlacementId, RenderRack> | undefined;
  const racksInPlacementOrder: RenderRack[] = [];
  for (let i = 0; i < datacenter.placements.length; i += 1) {
    const placement = datacenter.placements[i]!;
    const activity = alignedActivities[i]!;
    const cached = rackCache.get(placement);
    if (
      cached &&
      cached.datacenterId === datacenter.id &&
      cached.positionsPerRow === positionsPerRow &&
      cached.tick === state.tick &&
      cached.difficulty === state.difficulty &&
      cached.rack.status === activity.status &&
      cached.rack.reservedPowerKw === activity.reservedPowerKw &&
      cached.rack.billedPowerKw === activity.billedPowerKw
    ) {
      racksInPlacementOrder.push(cached.rack);
      continue;
    }
    if (!maintenanceById) {
      maintenanceById = new Map(
        summarizeDatacenterRackMaintenanceViewsFromState(state, datacenter.id).map((view) => [view.placementId, view]),
      );
      previousById = previousMemo
        ? rackByIdOf(previousMemo)
        : new Map((previousRacksArray ?? []).map((rack) => [rack.id, rack]));
    }
    const built = buildRack(datacenter, placement, activity, maintenanceById.get(placement.id)!);
    const before = previousById!.get(placement.id);
    const rack = before && rackEquals(before, built) ? before : built;
    rackCache.set(placement, {
      rack,
      datacenterId: datacenter.id,
      positionsPerRow,
      tick: state.tick,
      difficulty: state.difficulty,
    });
    racksInPlacementOrder.push(rack);
  }
  const sortedRacks = racksInPlacementOrder.sort(
    (left, right) => left.slot.row - right.slot.row || left.slot.position - right.slot.position,
  );
  const stableRacks =
    previousRacksArray && sameElements(previousRacksArray, sortedRacks) ? previousRacksArray : sortedRacks;

  // Racks that vanished (removed or moved away) relative to the previous model.
  let removedRacks: readonly RenderRack[] = [];
  if (previousRacksArray && stableRacks !== previousRacksArray) {
    const currentIds = new Set<RackPlacementId>();
    for (const rack of stableRacks) currentIds.add(rack.id);
    removedRacks = previousRacksArray.filter((rack) => !currentIds.has(rack.id));
  }

  const upgradeView = summarizeDatacenterUpgradeViewFromState(state, datacenter.id);
  const staffingView = selectDatacenterMaintenanceStaffingViewFromState(state, datacenter.id);
  const usage = datacenterUsage(datacenter);
  const effective = upgradeView.infrastructure.effective;
  const grid = {
    rows: datacenter.spec.rows,
    positionsPerRow: datacenter.spec.positionsPerRow,
    totalSlots: slotCount(datacenter.spec),
  };
  const staffing: RenderDatacenterStaffing = {
    maintenanceStaff: staffingView.currentStaff,
    maxMaintenanceStaff: staffingView.maxStaff,
    canIncrease: staffingView.canIncrease,
    canDecrease: staffingView.canDecrease,
    availableRegionalStaff: staffingView.availableRegionalStaff,
    repairSpeedDaysPerDay: staffingView.repairSpeedDaysPerDay,
    repairingRackCount: staffingView.repairingRackCount,
    totalRackCount: staffingView.totalRackCount,
    averageRackAgeMonths: staffingView.averageRackAgeMonths,
  };

  const next: RenderDatacenter = {
    id: datacenter.id,
    name: datacenter.name,
    regionId: datacenter.regionId,
    specId: datacenter.spec.id,
    tier: datacenterTier(datacenter.spec),
    grid,
    builtAtTick: datacenter.builtAtTick,
    infrastructure: effective,
    baseInfrastructure: upgradeView.infrastructure.base,
    upgrades: toUpgradeTracks(upgradeView),
    fixedMonthlyUpgradeOpex: upgradeView.fixedMonthlyUpgradeOpex,
    staffing,
    power,
    usage,
    utilization: {
      power: ratio(usage.powerKw, effective.rackPowerCapacityKw),
      cooling: ratio(usage.heatOutputBtuPerHr, effective.coolingCapacityBtuPerHr),
      network: ratio(usage.bandwidthGbps, effective.bandwidthGbps),
      slots: ratio(usage.slotsUsed, grid.totalSlots),
    },
    fabric: { eligible: fabric.eligible, connected: fabric.connected },
    rackIds: stableRacks.map((rack) => rack.id),
    lotId: datacenter.lotId,
  };

  const finalDatacenter = reuseIfEqual(previousDatacenter, next);

  datacenterMemos.set(finalDatacenter, {
    placements: datacenter.placements,
    spec: datacenter.spec,
    upgrades: datacenter.upgrades,
    maintenanceStaff: datacenter.maintenanceStaff,
    name: datacenter.name,
    regionId: datacenter.regionId,
    lotId: datacenter.lotId,
    region,
    regionalStaffRemaining: regionalStaff,
    tick: state.tick,
    difficulty: state.difficulty,
    demand,
    fabricConnected: fabric.connected,
    fabricEligible: fabric.eligible,
    activities,
    racks: stableRacks,
  });
  return { datacenter: finalDatacenter, racks: stableRacks, removedRacks };
}

function datacenterOverlay(datacenter: RenderDatacenter): DatacenterOverlayValues {
  const total = datacenter.staffing.totalRackCount;
  return {
    power: clamp01(datacenter.utilization.power),
    thermal: clamp01(datacenter.utilization.cooling),
    network: clamp01(datacenter.utilization.network),
    health: total > 0 ? clamp01(1 - datacenter.staffing.repairingRackCount / total) : 1,
  };
}

function toBuilding(datacenter: RenderDatacenter): RenderBuilding {
  const level = (trackId: DatacenterUpgradeTrackId) => datacenter.upgrades[trackId]?.level ?? 0;
  return {
    id: datacenter.id,
    datacenterId: datacenter.id,
    regionId: datacenter.regionId,
    specId: datacenter.specId,
    tier: datacenter.tier,
    grid: datacenter.grid,
    coolingType: datacenter.infrastructure.coolingType,
    coolingLevel: level("cooling"),
    networkType: datacenter.infrastructure.networkType,
    networkLevel: level("networkType"),
    onsiteGenerationLevel: level("onsiteGeneration"),
    onsiteGenerationKw: datacenter.infrastructure.onsiteGenerationCapacityKw,
    gridImportKw: datacenter.infrastructure.gridImportCapacityKw,
    fabricConnected: datacenter.fabric.connected,
    maintenanceStaff: datacenter.staffing.maintenanceStaff,
  };
}

// ── Regions ──────────────────────────────────────────────────────────────────

/** What a projected region grid was derived from, so a tick that changes neither reuses it without re-querying. */
interface RegionGridMemo {
  source: RegionGrid;
  /** `lotId` of every datacenter in the region, in state order. */
  occupancy: string;
}

const regionGridMemos = new WeakMap<RenderRegionGrid, RegionGridMemo>();

function projectRegionGrid(
  state: GameState,
  region: Region,
  previous: RenderRegionGrid | undefined,
): RenderRegionGrid {
  const occupancy = state.datacenters
    .filter((datacenter) => datacenter.regionId === region.id)
    .map((datacenter) => `${datacenter.id}=${datacenter.lotId}`)
    .join(",");
  const memo = previous ? regionGridMemos.get(previous) : undefined;
  if (previous && memo && memo.source === region.grid && memo.occupancy === occupancy) return previous;

  const next: RenderRegionGrid = {
    cols: region.grid.cols,
    rows: region.grid.rows,
    lots: regionLotViews(state, region.id).map((view) => ({
      id: view.id,
      col: view.col,
      row: view.row,
      kind: view.kind,
      ...(view.occupantDatacenterId !== undefined ? { occupantDatacenterId: view.occupantDatacenterId } : {}),
    })),
  };
  const final = reuseIfEqual(previous, next);
  regionGridMemos.set(final, { source: region.grid, occupancy });
  return final;
}

function projectRegion(
  region: Region,
  datacenterIds: readonly DatacenterId[],
  fabric: RenderRegion["fabric"],
  grid: RenderRegionGrid,
  previous: RenderRegion | undefined,
): RenderRegion {
  const next: RenderRegion = {
    id: region.id,
    name: region.name,
    code: region.code,
    city: region.city,
    coordinates: { x: region.coordinates.x, y: region.coordinates.y },
    powerCostPerKwh: region.powerCostPerKwh,
    staffWage: region.staffWage,
    taxRate: region.taxRate,
    totalPowerAvailable: region.totalPowerAvailable,
    powerUsed: region.powerUsed,
    powerRemaining: region.totalPowerAvailable - region.powerUsed,
    totalStaffAvailable: region.totalStaffAvailable,
    staffUsed: region.staffUsed,
    staffRemaining: region.totalStaffAvailable - region.staffUsed,
    affinityKeys: AFFINITY_KEYS.filter((key) => regionIdsForContractAffinity(key, [region]).length > 0),
    fabric,
    datacenterIds,
    grid,
  };
  return reuseIfEqual(previous, next);
}

function regionOverlay(region: RenderRegion): RegionOverlayValues {
  return {
    powerRemaining: clamp01(ratio(region.powerRemaining, region.totalPowerAvailable)),
    staffRemaining: clamp01(ratio(region.staffRemaining, region.totalStaffAvailable)),
  };
}

// ── Map assembly helpers ─────────────────────────────────────────────────────

/** Rebuilds a small map from `entries`, returning `previous` itself when nothing changed. */
function stableMap<K, V>(previous: ReadonlyMap<K, V> | undefined, entries: readonly (readonly [K, V])[]): ReadonlyMap<K, V> {
  const next = new Map<K, V>(entries);
  return previous && sameMapEntries(previous, next) ? previous : next;
}

// ── Entry point ──────────────────────────────────────────────────────────────

export function createEmptyRenderModel(): RenderModel {
  return {
    seed: 0,
    game: { speed: 0, paused: true },
    tick: 0,
    subtick: 0,
    regions: new Map(),
    datacenters: new Map(),
    racks: new Map(),
    buildings: new Map(),
    overlays: { racks: new Map(), datacenters: new Map(), regions: new Map() },
    racksByDatacenter: new Map(),
  };
}

export function projectRenderModel(state: GameState, prev?: RenderModel): RenderModel {
  const regionById = new Map<RegionId, Region>(state.map.regions.map((region) => [region.id, region]));
  const demandByDatacenter = buildAssignedDemandByDatacenter(selectLiveContracts(contractsFromState(state)));

  const regionFabricViews = summarizeAllRegionFabricViewsFromState(state);
  const fabricByDatacenter = new Map<DatacenterId, { connected: boolean; eligible: boolean }>();
  for (const view of regionFabricViews) {
    for (const entry of view.datacenters) {
      fabricByDatacenter.set(entry.dcId, { connected: entry.fabricConnected, eligible: entry.fabricEligible });
    }
  }
  const regionalStaffRemaining = new Map<RegionId, number>(
    state.map.regions.map((region) => [region.id, regionStaffRemaining(region, state.datacenters)]),
  );

  const context: ProjectionContext = {
    state,
    regionById,
    demandByDatacenter,
    regionalStaffRemaining,
    fabricByDatacenter,
    prev,
  };

  // Datacenters, racks, buildings.
  const projections = state.datacenters.map((datacenter) => projectDatacenter(context, datacenter));
  const datacenterEntries = projections.map(({ datacenter }) => [datacenter.id, datacenter] as const);
  const rackArrayEntries = projections.map(({ datacenter, racks }) => [datacenter.id, racks] as const);
  const buildingEntries = projections.map(({ datacenter }) => {
    const previousBuilding = prev?.buildings.get(datacenter.id);
    return [datacenter.id, reuseIfEqual(previousBuilding, toBuilding(datacenter))] as const;
  });

  const datacenters = stableMap(prev?.datacenters, datacenterEntries);
  const racksByDatacenter = stableMap(prev?.racksByDatacenter, rackArrayEntries);
  const buildings = stableMap(prev?.buildings, buildingEntries);

  // Flat rack + rack-overlay indexes, patched incrementally from `prev` when possible.
  const racks = patchRackIndex(prev?.racks, prev, racksByDatacenter, projections, (rack) => rack);
  const rackOverlays = patchRackIndex(prev?.overlays.racks, prev, racksByDatacenter, projections, rackOverlayValues);

  // Regions.
  const datacenterIdsByRegion = new Map<RegionId, DatacenterId[]>();
  for (const datacenter of state.datacenters) {
    const list = datacenterIdsByRegion.get(datacenter.regionId) ?? [];
    list.push(datacenter.id);
    datacenterIdsByRegion.set(datacenter.regionId, list);
  }
  const fabricByRegion = new Map(regionFabricViews.map((view) => [view.regionId, view] as const));
  const regionEntries = state.map.regions.map((region) => {
    const view = fabricByRegion.get(region.id)!;
    const previousRegion = prev?.regions.get(region.id);
    const projected = projectRegion(
      region,
      datacenterIdsByRegion.get(region.id) ?? [],
      { active: view.active, memberDcIds: view.memberDcIds, eligibleDcIds: view.eligibleDcIds },
      projectRegionGrid(state, region, previousRegion?.grid),
      previousRegion,
    );
    return [region.id, projected] as const;
  });
  const regions = stableMap(prev?.regions, regionEntries);

  const datacenterOverlays = stableMap(
    prev?.overlays.datacenters,
    [...datacenters.values()].map((datacenter) => [datacenter.id, overlayFor(datacenter, prev)] as const),
  );
  const regionOverlays = stableMap(
    prev?.overlays.regions,
    [...regions.values()].map((region) => [region.id, regionOverlayFor(region, prev)] as const),
  );

  const overlays: RenderOverlays =
    prev &&
    prev.overlays.racks === rackOverlays &&
    prev.overlays.datacenters === datacenterOverlays &&
    prev.overlays.regions === regionOverlays
      ? prev.overlays
      : { racks: rackOverlays, datacenters: datacenterOverlays, regions: regionOverlays };

  return {
    seed: state.seed,
    game: { speed: state.game.speed, paused: state.game.paused },
    tick: state.tick,
    subtick: state.subtick,
    regions,
    datacenters,
    racks,
    buildings,
    overlays,
    racksByDatacenter,
  };
}

function overlayFor(datacenter: RenderDatacenter, prev: RenderModel | undefined): DatacenterOverlayValues {
  return reuseIfEqual(prev?.overlays.datacenters.get(datacenter.id), datacenterOverlay(datacenter));
}

function regionOverlayFor(region: RenderRegion, prev: RenderModel | undefined): RegionOverlayValues {
  return reuseIfEqual(prev?.overlays.regions.get(region.id), regionOverlay(region));
}

function patchRackIndex<V>(
  previousIndex: ReadonlyMap<RackPlacementId, V> | undefined,
  prev: RenderModel | undefined,
  racksByDatacenter: ReadonlyMap<DatacenterId, readonly RenderRack[]>,
  projections: readonly DatacenterProjection[],
  project: (rack: RenderRack) => V,
): ReadonlyMap<RackPlacementId, V> {
  if (!prev || !previousIndex) {
    const fresh = new Map<RackPlacementId, V>();
    for (const racks of racksByDatacenter.values()) {
      for (const rack of racks) fresh.set(rack.id, project(rack));
    }
    return fresh;
  }

  // Removed datacenters take all of their previous racks with them.
  const removedDatacenterRacks: RenderRack[] = [];
  for (const [dcId, racks] of prev.racksByDatacenter) {
    if (!racksByDatacenter.has(dcId)) removedDatacenterRacks.push(...racks);
  }

  let next: Map<RackPlacementId, V> | undefined;
  const ensure = () => (next ??= new Map(previousIndex));
  // Delete first, then set: a rack that moved between two datacenters must end up under its new owner, and the
  // identity guard never deletes an entry that already belongs to a different (newer) rack object.
  const erase = (rack: RenderRack) => {
    if (previousIndex.get(rack.id) === project(rack)) ensure().delete(rack.id);
  };
  for (const rack of removedDatacenterRacks) erase(rack);
  for (const projection of projections) {
    for (const rack of projection.removedRacks) erase(rack);
  }
  // A datacenter whose rack array is the one `prev` already holds cannot contribute changes. For the others, compare
  // each rack with what the index holds (one Map lookup) instead of trusting any cache: this keeps the result correct
  // even when `prev` is stale or from another game that happens to reuse ids.
  for (const projection of projections) {
    if (projection.racks === prev.racksByDatacenter.get(projection.datacenter.id)) continue;
    for (const rack of projection.racks) {
      const projected = project(rack);
      if (previousIndex.get(rack.id) !== projected) ensure().set(rack.id, projected);
    }
  }
  return next ?? previousIndex;
}
