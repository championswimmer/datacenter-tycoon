import { contractsFromState, stripDerivedContractViews, withDerivedContractViews } from "../contracts/lifecycle.js";
import { withContractSlaDefaults } from "../contracts/sla.js";
import { backfillFinancialHistoryFromLedger } from "../state/financial-history.js";
import { attachRegionLots, type LegacyDatacenter, type LegacyRegion } from "../state/region-lots.js";
import type { GameState, PersistedGameState, Subtick } from "../types.js";

export const SAVE_VERSION = 16;

/** The save was written by another version of the game. There is no migration: the player starts a new game. */
export class OutdatedSaveError extends Error {
	readonly saveVersion: number;

	constructor(saveVersion: number) {
		super(
			`This save was made with a different version of Datacenter Tycoon (save version ${saveVersion}, ` +
				`this game reads ${SAVE_VERSION}) and can no longer be loaded. Start a new game.`,
		);
		this.name = "OutdatedSaveError";
		this.saveVersion = saveVersion;
	}
}

export interface SaveEnvelope<TState = PersistedGameState> {
	saveVersion: number;
	state: TState;
}

type LegacyPersistedGameState = Omit<PersistedGameState, "map" | "datacenters"> & {
	map: Omit<PersistedGameState["map"], "regions"> & { regions: LegacyRegion[] };
	datacenters: LegacyDatacenter[];
	subtick?: Subtick;
	financialHistory?: PersistedGameState["financialHistory"];
};

function isSaveEnvelope(value: unknown): value is SaveEnvelope<LegacyPersistedGameState> {
	if (!value || typeof value !== "object") {
		return false;
	}

	return "saveVersion" in value && "state" in value;
}

function attachInitialSubtick(state: LegacyPersistedGameState): LegacyPersistedGameState {
	return {
		...state,
		subtick: (state.subtick ?? (0 as Subtick)) as Subtick,
	};
}

function attachContractSlaDefaults(state: PersistedGameState): PersistedGameState {
	const contracts = contractsFromState({
		contracts: state.contracts.map(withContractSlaDefaults),
		contractMarket: state.contractMarket?.map(withContractSlaDefaults) ?? [],
		activeContracts: state.activeContracts?.map(withContractSlaDefaults) ?? [],
	});
	return {
		...state,
		contracts,
		contractMarket: state.contractMarket?.map(withContractSlaDefaults),
		activeContracts: state.activeContracts?.map(withContractSlaDefaults),
	};
}

function attachFinancialHistory(state: LegacyPersistedGameState): LegacyPersistedGameState {
	return {
		...state,
		financialHistory:
			state.financialHistory && state.financialHistory.length > 0
				? state.financialHistory
				: backfillFinancialHistoryFromLedger(state),
	};
}

function rehydrateDerivedContractViews(state: PersistedGameState): GameState {
	return withDerivedContractViews({
		...state,
		contractMarket: [],
		activeContracts: [],
	} as GameState);
}

function attachModernDefaults(state: LegacyPersistedGameState): GameState {
	return rehydrateDerivedContractViews(
		attachContractSlaDefaults(attachRegionLots(attachFinancialHistory(attachInitialSubtick(state)))),
	);
}

export function migrate(envelope: SaveEnvelope<LegacyPersistedGameState>): SaveEnvelope<GameState> {
	if (envelope.saveVersion !== SAVE_VERSION) {
		throw new OutdatedSaveError(envelope.saveVersion);
	}

	return {
		...envelope,
		state: attachModernDefaults(envelope.state),
	};
}

export function serialize(state: GameState): string {
	return JSON.stringify({
		saveVersion: SAVE_VERSION,
		state: stripDerivedContractViews(state),
	} satisfies SaveEnvelope);
}

export function deserialize(json: string): GameState {
	const parsed = JSON.parse(json) as unknown;
	if (!isSaveEnvelope(parsed)) {
		throw new Error("Invalid save envelope.");
	}

	return migrate(parsed).state;
}
