/**
 * RenderModel types (#98).
 *
 * A `RenderModel` is a plain, JSON-serialisable, id-keyed projection of a `GameState` snapshot that the scene layer
 * consumes. Every gameplay-derived number in here comes from a `@datacenter-tycoon/game-logic` query helper; this
 * package never re-implements a rule. Objects are treated as immutable: when an entity did not change between two
 * projections its object keeps the same reference, so consumers can diff by `===`.
 */
import type {
  CoolingType,
  ContractRegionAffinityKey,
  DatacenterId,
  DatacenterInfrastructureProfile,
  DatacenterNetworkType,
  DatacenterSpecId,
  DatacenterUpgradeTrackId,
  RackActivityStatus,
  RackHealthStatus,
  RackKind,
  RackPlacementId,
  RackPowerSummary,
  RackSpecId,
  RackTier,
  RegionId,
  RegionLotKind,
} from "@datacenter-tycoon/game-logic";

/** Slot of a rack on the datacenter floor grid (`row` × `position`). */
export interface RenderRackSlot {
  row: number;
  position: number;
  /** `row * positionsPerRow + position`: a stable O(1) slot key within one datacenter. */
  index: number;
}

export interface RenderRack {
  id: RackPlacementId;
  datacenterId: DatacenterId;
  specId: RackSpecId;
  kind: RackKind;
  /** Rack tier from the rack catalogue; `0` for a spec the catalogue does not know (never throws). */
  tier: RackTier;
  slot: RenderRackSlot;
  /** `idle` / `active` come from the rack activity view; `repairing` mirrors the placement health. */
  status: RackActivityStatus;
  health: RackHealthStatus;
  installedAtTick: number;
  ageMonths: number;
  /** 0–100, only meaningful while `health === "repairing"`. */
  repairCompletionPercent: number;
  /** Probability (0–1) the rack fails in the next window, from the maintenance view. */
  failureProbability: number;
  reservedPowerKw: number;
  billedPowerKw: number;
  /** Rack-spec draw / heat / bandwidth, for overlays. */
  powerDrawKw: number;
  heatOutputBtuPerHr: number;
  bandwidthGbps: number;
}

/** One upgrade track (cooling / network / on-site generation) as a ladder position. */
export interface RenderUpgradeTrack {
  trackId: DatacenterUpgradeTrackId;
  label: string;
  nodeId: string;
  nodeLabel: string;
  /** Zero-based index of the current node on the ladder. */
  level: number;
  /** Number of ladder nodes (`level === totalLevels - 1` means maxed). */
  totalLevels: number;
  maxed: boolean;
}

export interface RenderDatacenterStaffing {
  /** Extra maintenance staff hired for this datacenter. */
  maintenanceStaff: number;
  maxMaintenanceStaff: number;
  canIncrease: boolean;
  canDecrease: boolean;
  availableRegionalStaff: number;
  repairSpeedDaysPerDay: number;
  repairingRackCount: number;
  totalRackCount: number;
  averageRackAgeMonths: number;
}

/** Share (0–1, can exceed 1 only if the sim allowed over-subscription) of each effective capacity in use. */
export interface RenderDatacenterUtilization {
  power: number;
  cooling: number;
  network: number;
  slots: number;
}

export interface RenderDatacenter {
  id: DatacenterId;
  name: string;
  regionId: RegionId;
  specId: DatacenterSpecId;
  /** Size class ordinal (0 = smallest catalogue spec); drives which building shell is shown. */
  tier: number;
  grid: { rows: number; positionsPerRow: number; totalSlots: number };
  builtAtTick: number;
  /** Effective (upgrade-aware) infrastructure from the canonical resolvers — never blueprint spec fields. */
  infrastructure: DatacenterInfrastructureProfile;
  /** Blueprint-default infrastructure (before upgrades), also from the canonical resolvers. */
  baseInfrastructure: DatacenterInfrastructureProfile;
  upgrades: Readonly<Partial<Record<DatacenterUpgradeTrackId, RenderUpgradeTrack>>>;
  fixedMonthlyUpgradeOpex: number;
  staffing: RenderDatacenterStaffing;
  /** Usage totals and the rack power split (idle / active / repairing counts) for overlays. */
  power: RackPowerSummary;
  usage: { powerKw: number; heatOutputBtuPerHr: number; bandwidthGbps: number; slotsUsed: number };
  utilization: RenderDatacenterUtilization;
  fabric: { eligible: boolean; connected: boolean };
  /** Rack ids in grid order (row-major). Stable reference while the datacenter's racks are unchanged. */
  rackIds: readonly RackPlacementId[];
  /** The region lot (`Region.grid`, `RenderRegionLot.id`) this datacenter stands on (game logic, plan 057). */
  lotId: string;
}

/** What a building shell needs to show: its tier and the upgrade attachments. Changes rarely, so refs are stable. */
export interface RenderBuilding {
  id: DatacenterId;
  datacenterId: DatacenterId;
  regionId: RegionId;
  specId: DatacenterSpecId;
  tier: number;
  grid: RenderDatacenter["grid"];
  coolingType: CoolingType;
  coolingLevel: number;
  networkType: DatacenterNetworkType;
  networkLevel: number;
  onsiteGenerationLevel: number;
  onsiteGenerationKw: number;
  gridImportKw: number;
  fabricConnected: boolean;
  maintenanceStaff: number;
}

/** One lot of a region's grid (`regionLotViews`): game logic decides the kind and who stands on it. */
export interface RenderRegionLot {
  /** `${regionId}:${col}:${row}`. */
  id: string;
  col: number;
  row: number;
  kind: RegionLotKind;
  /** The datacenter on this lot; omitted for free lots and infrastructure lots. */
  occupantDatacenterId?: DatacenterId;
}

/** A region's lot grid (row-major `lots`); roads follow its grid lines (`regionGridRoads`). */
export interface RenderRegionGrid {
  cols: number;
  rows: number;
  lots: readonly RenderRegionLot[];
}

export interface RenderRegion {
  id: RegionId;
  name: string;
  code: string;
  city: string;
  /** Map position in percent of the world map. */
  coordinates: { x: number; y: number };
  powerCostPerKwh: number;
  staffWage: number;
  taxRate: number;
  totalPowerAvailable: number;
  powerUsed: number;
  powerRemaining: number;
  totalStaffAvailable: number;
  staffUsed: number;
  staffRemaining: number;
  /** Contract region-affinity keys this region satisfies (canonical affinity catalogue). */
  affinityKeys: readonly ContractRegionAffinityKey[];
  fabric: { active: boolean; memberDcIds: readonly DatacenterId[]; eligibleDcIds: readonly DatacenterId[] };
  datacenterIds: readonly DatacenterId[];
  /** The region's lot grid with occupancy, from the game-logic lot queries. */
  grid: RenderRegionGrid;
}

/** Normalised (0–1) per-rack overlay intensities. `health` is 1 for a healthy low-risk rack and 0 while repairing. */
export interface RackOverlayValues {
  power: number;
  thermal: number;
  network: number;
  health: number;
}

export interface DatacenterOverlayValues {
  power: number;
  thermal: number;
  network: number;
  health: number;
}

export interface RegionOverlayValues {
  /** Share of the regional power pool still free (0–1). */
  powerRemaining: number;
  staffRemaining: number;
}

export interface RenderOverlays {
  racks: ReadonlyMap<RackPlacementId, RackOverlayValues>;
  datacenters: ReadonlyMap<DatacenterId, DatacenterOverlayValues>;
  regions: ReadonlyMap<RegionId, RegionOverlayValues>;
}

export interface RenderModel {
  /** `GameState.seed`: input of cosmetic procedural content (district layout, trees); never gameplay. */
  seed: number;
  /** Sim speed / pause flag for cosmetic clocks (`AnimationClock.setSim`). */
  game: { speed: number; paused: boolean };
  /** Tick / subtick the model was projected from (cosmetic clocks only; gameplay numbers are never interpolated). */
  tick: number;
  subtick: number;
  regions: ReadonlyMap<RegionId, RenderRegion>;
  datacenters: ReadonlyMap<DatacenterId, RenderDatacenter>;
  racks: ReadonlyMap<RackPlacementId, RenderRack>;
  buildings: ReadonlyMap<DatacenterId, RenderBuilding>;
  overlays: RenderOverlays;
  /**
   * Per-datacenter rack arrays, grid ordered. A datacenter whose array reference equals the previous model's has
   * identical racks, so scene sync can skip it without touching the individual racks.
   */
  racksByDatacenter: ReadonlyMap<DatacenterId, readonly RenderRack[]>;
}
