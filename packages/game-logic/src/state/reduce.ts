import { DEFAULT_MAINTENANCE_STAFF, MAX_MAINTENANCE_STAFF } from "../balance/maintenance.js";
import { acceptContract } from "../contracts/market.js";
import { isLiveContract, withDerivedContractViews } from "../contracts/lifecycle.js";
import { createDatacenterUpgradeProgress } from "../catalog/datacenter-upgrades.js";
import { DATACENTER_CATALOG } from "../catalog/datacenters.js";
import { RACK_CATALOG } from "../catalog/racks.js";
import { applyCapex } from "../economy/capex.js";
import { calculateMoveCost } from "../economy/move.js";
import { applyDatacenterUpgrade, canMoveRack, canPlaceRack, validateDatacenterUpgradeRequest } from "../entities/datacenter.js";
import { applyValidatedFabricLink, validateFabricLinkRequest } from "../entities/fabric.js";
import { regionDefaultLot, regionHasPowerAndStaffFor, regionOccupiedLotIds } from "../entities/region.js";
import { applyRegionUpgrade, validateRegionUpgrade } from "../entities/region-upgrades.js";
import { advanceSubtick } from "../sim/subtick.js";
import { tick } from "../sim/tick.js";
import { ensureRegionLots } from "./region-lots.js";
import { createEntityIndexView, createIndexedGameStateView } from "./indexed-view.js";
import type {
	ContractId,
	Datacenter,
	DatacenterId,
	DatacenterSpec,
	DatacenterSpecId,
	GameState,
	RackPlacement,
	RackPlacementId,
	RackSpec,
	RackSpecId,
	Region,
	RegionId,
	RegionLot,
	RegionUpgradeTrackId,
} from "../types.js";

export type Action =
	| {
			type: "BuildDatacenter";
			specId: DatacenterSpecId;
			dcId: DatacenterId;
			regionId: RegionId;
			/**
			 * Optional region lot to build on (`RegionLot.id`). When omitted the reducer takes the first free buildable lot
			 * (`defaultLotForNewDatacenter`). Never send `lotId: undefined`: omit the key.
			 */
			lotId?: string;
	  }
	| {
			type: "PlaceRack";
			dcId: DatacenterId;
			specId: RackSpecId;
			row: number;
			position: number;
			placementId: RackPlacementId;
	  }
	| { type: "RemoveRack"; dcId: DatacenterId; placementId: RackPlacementId }
	| {
			type: "MoveRack";
			dcId: DatacenterId;
			placementId: RackPlacementId;
			targetDcId: DatacenterId;
			row: number;
			position: number;
	  }
	| { type: "AcceptContract"; contractId: ContractId; dcId: DatacenterId }
	| { type: "CancelContract"; contractId: ContractId }
	| { type: "FabricLink"; sourceDcId: DatacenterId; targetDcId: DatacenterId }
	| { type: "UpgradeDatacenter"; dcId: DatacenterId; trackId: import("../types.js").DatacenterUpgradeTrackId; targetNodeId: string }
	| { type: "UpgradeRegion"; regionId: RegionId; trackId: RegionUpgradeTrackId; targetLevel: number }
	| { type: "SetMaintenanceStaff"; dcId: DatacenterId; maintenanceStaff: number }
	| { type: "SetAudioEnabled"; enabled: boolean }
	| { type: "UpdateAudioSettings"; settings: Partial<import("../types.js").AudioSettings> }
	| { type: "SetSpeed"; speed: number }
	| { type: "SetPaused"; paused: boolean }
	| { type: "Subtick" }
	| { type: "Tick" };

function getDatacenterSpec(specId: DatacenterSpecId): DatacenterSpec {
	const spec = DATACENTER_CATALOG[specId];
	if (!spec) {
		throw new Error(`Unknown datacenter spec: ${specId}`);
	}

	return spec;
}

function getRackSpec(specId: RackSpecId): RackSpec {
	const spec = RACK_CATALOG[specId];
	if (!spec) {
		throw new Error(`Unknown rack spec: ${specId}`);
	}

	return spec;
}

function getDatacenter(datacenterById: ReadonlyMap<DatacenterId, Datacenter>, dcId: DatacenterId): Datacenter {
	const datacenter = datacenterById.get(dcId);
	if (!datacenter) {
		throw new Error(`Unknown datacenter: ${dcId}`);
	}

	return datacenter;
}

function getRegion(regionById: ReadonlyMap<RegionId, Region>, regionId: RegionId): Region {
	const region = regionById.get(regionId);
	if (!region) {
		throw new Error(`Unknown region: ${regionId}`);
	}

	return region;
}

function replaceDatacenter(state: GameState, updatedDatacenter: Datacenter): GameState {
	return {
		...state,
		datacenters: state.datacenters.map((datacenter) =>
			datacenter.id === updatedDatacenter.id ? updatedDatacenter : datacenter,
		),
	};
}

function assertUniqueDatacenterId(datacenterById: ReadonlyMap<DatacenterId, Datacenter>, dcId: DatacenterId): void {
	if (datacenterById.has(dcId)) {
		throw new Error(`Datacenter already exists: ${dcId}`);
	}
}

function assertUniquePlacementId(state: GameState, placementId: RackPlacementId): void {
	if (
		state.datacenters.some((datacenter) =>
			datacenter.placements.some((placement) => placement.id === placementId),
		)
	) {
		throw new Error(`Rack placement already exists: ${placementId}`);
	}
}

/** Error codes carried in `error.data.code` when `BuildDatacenter` cannot find a lot. */
export type BuildDatacenterLotErrorCode = "lot_not_found" | "lot_not_buildable" | "lot_occupied" | "region_full";

function createBuildLotError(code: BuildDatacenterLotErrorCode, regionId: RegionId, lotId?: string): Error {
	const detail =
		code === "region_full"
			? `no free lot in region ${regionId}`
			: code === "lot_not_found"
				? `lot ${lotId} does not exist in region ${regionId}`
				: code === "lot_not_buildable"
					? `lot ${lotId} is reserved for infrastructure`
					: `lot ${lotId} already has a datacenter`;
	const error = new Error(`Cannot build datacenter: ${detail}`) as Error & { data?: unknown };
	error.data = lotId === undefined ? { code, regionId } : { code, regionId, lotId };
	return error;
}

function resolveBuildLot(state: GameState, region: Region, requestedLotId: string | undefined): RegionLot {
	if (requestedLotId === undefined) {
		const lot = regionDefaultLot(region, state.datacenters);
		if (!lot) {
			throw createBuildLotError("region_full", region.id);
		}

		return lot;
	}

	const lot = region.grid.lots.find((candidate) => candidate.id === requestedLotId);
	if (!lot) {
		throw createBuildLotError("lot_not_found", region.id, requestedLotId);
	}
	if (lot.kind !== "buildable") {
		throw createBuildLotError("lot_not_buildable", region.id, requestedLotId);
	}
	if (regionOccupiedLotIds(region.id, state.datacenters).has(lot.id)) {
		throw createBuildLotError("lot_occupied", region.id, requestedLotId);
	}

	return lot;
}

function buildDatacenter(
	state: GameState,
	specId: DatacenterSpecId,
	dcId: DatacenterId,
	regionId: RegionId,
	requestedLotId?: string,
): GameState {
	const indexedState = createEntityIndexView(state);
	assertUniqueDatacenterId(indexedState.datacenterById, dcId);
	const spec = getDatacenterSpec(specId);
	const region = getRegion(indexedState.regionById, regionId);
	if (!regionHasPowerAndStaffFor(region, spec, state.datacenters)) {
		throw new Error(`Insufficient power or staff in region: ${regionId}`);
	}
	const lot = resolveBuildLot(state, region, requestedLotId);

	const sameSpecCount = state.datacenters.filter((datacenter) => datacenter.spec.id === spec.id).length;
	const namedDatacenter: Datacenter = {
		id: dcId,
		name: sameSpecCount === 0 ? spec.name : `${spec.name} ${sameSpecCount + 1}`,
		spec,
		placements: [],
		builtAtTick: state.tick,
		regionId,
		lotId: lot.id,
		maintenanceStaff: DEFAULT_MAINTENANCE_STAFF,
		upgrades: createDatacenterUpgradeProgress(spec.id),
	};

	const updatedRegions = state.map.regions.map((r) =>
		r.id === regionId
			? {
					...r,
					powerUsed: r.powerUsed + spec.powerCapacityKw,
					staffUsed: r.staffUsed + spec.staffCount,
				}
			: r,
	);

	const debitedState = applyCapex(state, spec.capexCost, `Build datacenter: ${spec.name}`);
	return {
		...debitedState,
		datacenters: [...debitedState.datacenters, namedDatacenter],
		map: { ...debitedState.map, regions: updatedRegions },
	};
}

function createRackPlacementError(datacenter: Datacenter, reason: string): Error {
	const error = new Error(`Cannot place rack: ${reason}`) as Error & { data?: unknown };
	if (reason === "out_of_bounds") {
		error.data = {
			code: "out_of_bounds",
			dcId: datacenter.id,
			rows: datacenter.spec.rows,
			positionsPerRow: datacenter.spec.positionsPerRow,
		};
	}
	return error;
}

function placeRack(
	state: GameState,
	dcId: DatacenterId,
	specId: RackSpecId,
	row: number,
	position: number,
	placementId: RackPlacementId,
): GameState {
	const indexedState = createEntityIndexView(state);
	assertUniquePlacementId(state, placementId);
	const datacenter = getDatacenter(indexedState.datacenterById, dcId);
	const spec = getRackSpec(specId);
	const placementCheck = canPlaceRack(datacenter, spec, { row, position });
	if (!placementCheck.ok) {
		throw createRackPlacementError(datacenter, placementCheck.reason);
	}

	const placement: RackPlacement = {
		id: placementId,
		specId: spec.id,
		kind: spec.kind,
		installedAtTick: state.tick,
		health: "healthy",
		row,
		position,
	};
	const debitedState = applyCapex(state, spec.capexCost, `Purchase rack: ${spec.name}`);
	const refreshedDatacenter = {
		...datacenter,
		placements: [...datacenter.placements, placement],
	};

	return replaceDatacenter(debitedState, refreshedDatacenter);
}

function removeRack(state: GameState, dcId: DatacenterId, placementId: RackPlacementId): GameState {
	const indexedState = createEntityIndexView(state);
	const datacenter = getDatacenter(indexedState.datacenterById, dcId);
	const placementExists = datacenter.placements.some((placement) => placement.id === placementId);
	if (!placementExists) {
		throw new Error(`Unknown rack placement: ${placementId}`);
	}

	return replaceDatacenter(state, {
		...datacenter,
		placements: datacenter.placements.filter((placement) => placement.id !== placementId),
	});
}

function moveRack(
	state: GameState,
	dcId: DatacenterId,
	placementId: RackPlacementId,
	targetDcId: DatacenterId,
	row: number,
	position: number,
): GameState {
	const indexedState = createEntityIndexView(state);
	const sourceDc = getDatacenter(indexedState.datacenterById, dcId);
	const placement = sourceDc.placements.find((p) => p.id === placementId);
	if (!placement) {
		throw new Error(`Unknown rack placement: ${placementId}`);
	}

	if (dcId === targetDcId) {
		throw new Error("Cannot move rack to the same datacenter");
	}

	const targetDc = getDatacenter(indexedState.datacenterById, targetDcId);
	const spec = getRackSpec(placement.specId);
	const moveCheck = canMoveRack(sourceDc, targetDc, placement, { row, position });
	if (!moveCheck.ok) {
		const reason = moveCheck.reason.replace(/^Cannot place rack: /, "");
		if (
			reason === "slot_taken" ||
			reason === "out_of_bounds" ||
			reason === "insufficient_power" ||
			reason === "insufficient_cooling" ||
			reason === "insufficient_bandwidth" ||
			reason === "cooling_type_mismatch"
		) {
			throw createRackPlacementError(targetDc, reason);
		}

		throw new Error(moveCheck.reason);
	}

	const cost = calculateMoveCost(spec, sourceDc.regionId, targetDc.regionId);
	const debitedState = applyCapex(state, cost, `Move rack: ${spec.name} to ${targetDc.name}`);

	const movedPlacement: RackPlacement = {
		...placement,
		row,
		position,
	};

	const updatedSourceDc = {
		...sourceDc,
		placements: sourceDc.placements.filter((p) => p.id !== placementId),
	};
	const updatedTargetDc = {
		...targetDc,
		placements: [...targetDc.placements, movedPlacement],
	};

	return replaceDatacenter(replaceDatacenter(debitedState, updatedSourceDc), updatedTargetDc);
}

function upgradeDatacenter(
	state: GameState,
	dcId: DatacenterId,
	trackId: import("../types.js").DatacenterUpgradeTrackId,
	targetNodeId: string,
): GameState {
	const indexedState = createEntityIndexView(state);
	const datacenter = getDatacenter(indexedState.datacenterById, dcId);
	const validated = validateDatacenterUpgradeRequest(datacenter, trackId, targetNodeId);
	const debitedState = applyCapex(
		state,
		validated.capexCost,
		`Upgrade datacenter: ${datacenter.name} ${validated.trackLabel} → ${validated.targetNode.label}`,
	);
	const refreshedDatacenter = applyDatacenterUpgrade(datacenter, trackId, targetNodeId);
	return replaceDatacenter(debitedState, refreshedDatacenter);
}

function cancelContract(state: GameState, contractId: ContractId): GameState {
	const indexedState = createIndexedGameStateView(state);
	const contract = indexedState.contractById.get(contractId);
	if (!contract) {
		throw new Error(`Unknown active contract: ${contractId}`);
	}

	if (!isLiveContract(contract)) {
		throw new Error(`Contract cannot be cancelled from lifecycle state: ${contract.lifecycleState}`);
	}

	return withDerivedContractViews({
		...state,
		contracts: indexedState.contracts.map((candidate) =>
			candidate.id === contractId
				? {
						...candidate,
						lifecycleState: "cancelled",
						status: "cancelled",
						closedAtTick: state.tick,
				  }
				: candidate,
		),
	});
}

function linkRegionalFabric(state: GameState, sourceDcId: DatacenterId, targetDcId: DatacenterId): GameState {
	const validated = validateFabricLinkRequest(state, sourceDcId, targetDcId);
	const debitedState = applyCapex(
		state,
		validated.capexCost,
		validated.mode === "bootstrap"
			? `Create regional fabric: ${validated.sourceDc.name} ↔ ${validated.targetDc.name}`
			: `Join regional fabric: ${validated.sourceDc.name} ↔ ${validated.targetDc.name}`,
	);

	return {
		...debitedState,
		map: {
			...debitedState.map,
			regions: debitedState.map.regions.map((region) =>
				region.id === validated.regionId ? applyValidatedFabricLink(region, validated) : region,
			),
		},
	};
}

function upgradeRegion(
	state: GameState,
	regionId: RegionId,
	trackId: RegionUpgradeTrackId,
	targetLevel: number,
): GameState {
	const region = getRegion(createEntityIndexView(state).regionById, regionId);
	const level = validateRegionUpgrade(region, trackId, targetLevel);
	const debitedState = applyCapex(state, level.capexCost, `Upgrade region: ${region.name} → ${level.label}`);

	return {
		...debitedState,
		map: {
			...debitedState.map,
			regions: debitedState.map.regions.map((candidate) =>
				candidate.id === regionId ? applyRegionUpgrade(candidate, trackId, targetLevel) : candidate,
			),
		},
	};
}

function clampMaintenanceStaff(maintenanceStaff: number): number {
	return Math.max(0, Math.min(MAX_MAINTENANCE_STAFF, maintenanceStaff));
}

function setMaintenanceStaff(state: GameState, dcId: DatacenterId, maintenanceStaff: number): GameState {
	if (!Number.isFinite(maintenanceStaff) || !Number.isInteger(maintenanceStaff)) {
		throw new Error(`Invalid maintenance staff: ${maintenanceStaff}`);
	}

	const indexedState = createEntityIndexView(state);
	const datacenter = getDatacenter(indexedState.datacenterById, dcId);
	const nextMaintenanceStaff = clampMaintenanceStaff(maintenanceStaff);
	const delta = nextMaintenanceStaff - datacenter.maintenanceStaff;
	if (delta === 0) {
		return replaceDatacenter(state, {
			...datacenter,
			maintenanceStaff: nextMaintenanceStaff,
		});
	}

	const region = getRegion(indexedState.regionById, datacenter.regionId);

	if (delta > 0 && region.staffUsed + delta > region.totalStaffAvailable) {
		throw new Error(`Insufficient staff available in region: ${region.id}`);
	}

	const updatedRegions = state.map.regions.map((candidate) =>
		candidate.id === region.id
			? {
					...candidate,
					staffUsed: candidate.staffUsed + delta,
				}
			: candidate,
	);

	return {
		...replaceDatacenter(state, {
			...datacenter,
			maintenanceStaff: nextMaintenanceStaff,
		}),
		map: {
			...state.map,
			regions: updatedRegions,
		},
	};
}

function assertNever(value: never): never {
	throw new Error(`Unhandled action: ${JSON.stringify(value)}`);
}

export function reduce(state: GameState, action: Action): GameState {
	switch (action.type) {
		case "BuildDatacenter":
			// States persisted before region lots existed (e.g. stored verified-run states) get their lots on first use.
			return buildDatacenter(ensureRegionLots(state), action.specId, action.dcId, action.regionId, action.lotId);
		case "PlaceRack":
			return placeRack(state, action.dcId, action.specId, action.row, action.position, action.placementId);
		case "RemoveRack":
			return removeRack(state, action.dcId, action.placementId);
		case "MoveRack":
			return moveRack(state, action.dcId, action.placementId, action.targetDcId, action.row, action.position);
		case "AcceptContract":
			return acceptContract(state, action.contractId, action.dcId);
		case "CancelContract":
			return cancelContract(state, action.contractId);
		case "FabricLink":
			return linkRegionalFabric(state, action.sourceDcId, action.targetDcId);
		case "UpgradeDatacenter":
			return upgradeDatacenter(state, action.dcId, action.trackId, action.targetNodeId);
		case "UpgradeRegion":
			return upgradeRegion(state, action.regionId, action.trackId, action.targetLevel);
		case "SetMaintenanceStaff":
			return setMaintenanceStaff(state, action.dcId, action.maintenanceStaff);
		case "SetAudioEnabled":
			return {
				...state,
				audioEnabled: action.enabled,
				audioSettings: { ...state.audioSettings, master: action.enabled },
			};
		case "UpdateAudioSettings":
			return {
				...state,
				audioSettings: { ...state.audioSettings, ...action.settings },
				audioEnabled: action.settings.master ?? state.audioSettings.master,
			};
		case "SetSpeed":
			return {
				...state,
				game: { ...state.game, speed: action.speed, paused: action.speed === 0 },
			};
		case "SetPaused":
			return {
				...state,
				game: { ...state.game, paused: action.paused },
			};
		case "Subtick":
			return advanceSubtick(state);
		case "Tick":
			return tick(state);
		default:
			return assertNever(action);
	}
}
