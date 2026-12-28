import type { LeaderboardSyncOutcome, LeaderboardSyncTarget } from "../online/syncer.js";
import type {
	Action,
	Capacity,
	Contract,
	ContractRegionAffinityKey,
	Datacenter,
	DatacenterCapacityFromStateSummary,
	DatacenterInfrastructureView,
	DatacenterMaintenanceStaffingView,
	DatacenterSpec,
	DatacenterUpgradeView,
	GameState,
	LedgerEntry,
	RackHealthStatus,
	RackSpec,
	RegionLot,
	RegionUpgradeSummary,
} from "@datacenter-tycoon/game-logic";
import type { CliVerifiedRunState } from "../online/verified-run.js";

export type RpcVersion = "2.0";

export enum RpcErrorCode {
	ParseError = -32700,
	InvalidRequest = -32600,
	MethodNotFound = -32601,
	InvalidParams = -32602,
	InternalError = -32603,
	RuntimeError = -32000,
	VersionMismatch = -32001,
	NotSubscribed = -32002,
}

export type QueryKind = "snapshot" | "status" | "list" | "catalog" | "verification";
export type ControlOp = "pause" | "resume" | "set-speed" | "save-now" | "shutdown" | "sync-leaderboard";
export type SubscriptionEventKind = "state" | "ledger" | "subtick" | "tick";
export type RpcMethod = "hello" | "dispatch" | "query" | "subscribe" | "unsubscribe" | "control";

export interface ContractCapacityErrorData {
	code: "insufficient_capacity";
	dcId: string;
	required: Capacity;
	available: Capacity;
}

export interface ContractRegionAffinityView {
	key: ContractRegionAffinityKey;
	label: string;
	allowedRegionIds: string[];
	allowedRegions: string[];
}

export interface ContractRegionMismatchErrorData {
	code: "region_not_allowed";
	dcId: string;
	dcRegionId: string;
	affinityKey: ContractRegionAffinityKey;
	allowedRegionIds: string[];
}

export interface RpcError {
	code: RpcErrorCode;
	message: string;
	data?: unknown;
}

export interface RpcRequest<P = unknown> {
	jsonrpc: RpcVersion;
	id?: number;
	method: RpcMethod;
	params?: P;
}

export interface RpcResponse<R = unknown> {
	jsonrpc: RpcVersion;
	id: number;
	result?: R;
	error?: RpcError;
}

export interface RpcEvent<E = unknown> {
	jsonrpc: RpcVersion;
	method: "event";
	params: {
		subId: number;
		event: E;
	};
}

export interface HelloParams {
	clientVersion: string;
}

export interface HelloResult {
	daemonVersion: string;
	saveVersion: number;
	tick: number;
	/** Absolute path of the save the daemon has open. Absent from daemons started by an older CLI. */
	savePath?: string;
}

export interface SnapshotQuery {
	kind: "snapshot";
}

export interface StatusQuery {
	kind: "status";
}

export interface ListQuery {
	kind: "list";
	target: "datacenters" | "racks" | "market-contracts" | "active-contracts" | "contracts";
	dcId?: string;
}

export interface CatalogQuery {
	kind: "catalog";
	target: "datacenters" | "racks";
}

export interface VerificationQuery {
	kind: "verification";
}

export type QueryParams = SnapshotQuery | StatusQuery | ListQuery | CatalogQuery | VerificationQuery;

export interface SubscribeParams {
	events: SubscriptionEventKind[];
}

export interface SubscribeResult {
	subId: number;
}

export interface UnsubscribeParams {
	subId: number;
}

export type ControlParams =
	| { op: "pause" }
	| { op: "resume" }
	| { op: "save-now" }
	| { op: "shutdown" }
	| { op: "set-speed"; ticksPerSecond: number }
	| { op: "sync-leaderboard"; target: LeaderboardSyncTarget };

export type DispatchParams = Action;

export interface RuntimeStatus {
	paused: boolean;
	speedTps: number;
}

export interface StatusView extends RuntimeStatus {
	tick: number;
	subtick: number;
	dayOfMonth: number;
	cash: number;
	difficulty: "easy" | "hard";
	datacenterCount: number;
	rackCount: number;
	activeContractCount: number;
	marketContractCount: number;
}

export interface DatacenterListItem {
	datacenter: Datacenter;
	/** The region lot the datacenter stands on (from game-logic `datacenterLot`). */
	lot?: RegionLot;
	capacity: Capacity;
	capacitySummary: DatacenterCapacityFromStateSummary;
	infrastructure: DatacenterInfrastructureView;
	upgrades: DatacenterUpgradeView;
	/** Upgrades of the region the datacenter stands in (from game-logic `regionUpgradeSummaries`). */
	regionUpgrades?: RegionUpgradeSummary[];
	powerKw: number;
	powerCapacityKw: number;
	heatOutputBtuPerHr: number;
	coolingCapacityBtuPerHr: number;
	bandwidthGbps: number;
	bandwidthCapacityGbps: number;
	slotsUsed: number;
	totalSlots: number;
	/** Maintenance staffing state and economics derived from game-logic. */
	maintenance: DatacenterMaintenanceStaffingView;
}

export interface RackListItem {
	dcId: string;
	dcName: string;
	placementId: string;
	spec: RackSpec;
	row: number;
	position: number;
	installedAtTick: number;
	/** Current health state of the rack. */
	health: RackHealthStatus;
	/** Rack age in months (ticks since installation). */
	ageMonths: number;
	/**
	 * Monthly failure probability in [0, 1].
	 * Always 0 for repairing racks.
	 */
	failureProbability: number;
}

export type ListResult =
	| { kind: "datacenters"; items: DatacenterListItem[] }
	| { kind: "racks"; dcId: string; items: RackListItem[] }
	| { kind: "market-contracts"; items: Contract[] }
	| { kind: "active-contracts"; items: Contract[] }
	| { kind: "contracts"; market: Contract[]; active: Contract[]; history: Contract[] };

export type CatalogResult =
	| { kind: "datacenters"; items: DatacenterSpec[] }
	| { kind: "racks"; items: RackSpec[] };

export type QueryResult = GameState | StatusView | ListResult | CatalogResult | CliVerifiedRunState;

export interface DispatchResult {
	tick: number;
}

export interface EmptyResult {
	ok: true;
}

export interface SyncLeaderboardResult extends EmptyResult {
	sync: LeaderboardSyncOutcome;
}

export interface StateEvent extends RuntimeStatus {
	type: "state";
	tick: number;
	snapshot: GameState;
}

export interface SubtickEvent {
	type: "subtick";
	tick: number;
	subtick: number;
	dayOfMonth: number;
}

export interface TickEvent {
	type: "tick";
	tick: number;
}

export interface LedgerEvent {
	type: "ledger";
	tick: number;
	entries: LedgerEntry[];
}

export type SubscriptionEvent = StateEvent | SubtickEvent | TickEvent | LedgerEvent;

export type RpcRequestParams = HelloParams | DispatchParams | QueryParams | SubscribeParams | UnsubscribeParams | ControlParams;

export type RpcResult = HelloResult | DispatchResult | SubscribeResult | QueryResult | EmptyResult;
export type RpcServerMessage = RpcResponse<RpcResult> | RpcEvent<SubscriptionEvent>;

export type { Action } from "@datacenter-tycoon/game-logic";
