import type {
  Action,
  Difficulty,
  GameState,
  LeaderboardVerificationAction,
} from "@datacenter-tycoon/game-logic";
import {
  DAYS_PER_TICK,
  LEADERBOARD_RULESET_ID,
  LEADERBOARD_VERIFICATION_ACTION_TYPES,
} from "@datacenter-tycoon/game-logic";

export const DEFAULT_VERIFIED_RUN_RULESET_ID = LEADERBOARD_RULESET_ID;
/**
 * How many completed game months a run may drift from its acknowledged
 * checkpoint before it stops being eligible for verified submission. Mirrors
 * the backend's LEADERBOARD_VERIFICATION_MAX_TICK_DELTA — the server replays
 * and verifies the whole gap, so this only needs to stay in step with it.
 */
export const DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA = 15;
/** Mirrors the backend's LEADERBOARD_VERIFICATION_MAX_ACTION_COUNT. */
export const MAX_CHECKPOINT_ACTIONS = 1024;
/** Server rejections that no retry of the same journal can get past. */
const UNRECOVERABLE_SYNC_ERROR_CODES = new Set([
  "INVALID_VERIFIED_RUN",
  "UNKNOWN_RUN_HEAD",
  "STALE_RUN_HEAD",
  "RUN_RULESET_UNSUPPORTED",
  "RUN_TICK_GAP_EXCEEDED",
  "RUN_REPLAY_REJECTED",
]);

export type CliVerifiedRunStatus = "pending-genesis" | "verified" | "sync-pending" | "local-only";

export interface CliVerifiedRunGenesis {
  seed: number;
  difficulty: Difficulty;
  clientRunId: string;
  rulesetId: string;
}

export interface CliVerifiedRunCursor {
  rootHash: string;
  headHash: string;
  acknowledgedTick: number;
}

export interface CliVerifiedRunState {
  status: CliVerifiedRunStatus;
  genesis: CliVerifiedRunGenesis;
  cursor: CliVerifiedRunCursor | null;
  pendingActions: LeaderboardVerificationAction[];
  maxTickDelta: number;
  lastErrorCode: string | null;
  /**
   * Size of a checkpoint that was sent but not acknowledged. A retry sends exactly those actions again, which the
   * server answers idempotently if it had already accepted them (lost response, daemon killed mid-request).
   */
  inFlightActionCount?: number;
}

export interface VerifiedRunCheckpointSubmission {
  playerId: string;
  clientRunId: string;
  genesis?: {
    seed: number;
    difficulty: Difficulty;
    rulesetId: string;
  };
  parentHeadHash: string | null;
  actions: LeaderboardVerificationAction[];
}

export interface VerifiedRunCheckpointResponse {
  created: boolean;
  rootHash: string;
  headHash: string;
  gameMonth: number;
  metrics: {
    money: number;
    cumulativeRevenue: number;
    totalServers: number;
    computeCapacity: number;
    memoryCapacity: number;
    storageCapacity: number;
    gpuCapacity: number;
  };
}

export interface CliVerifiedRunController {
  getState(): CliVerifiedRunState;
  setState(state: CliVerifiedRunState): void;
  update(updater: (state: CliVerifiedRunState) => CliVerifiedRunState): CliVerifiedRunState;
}

const VERIFICATION_ACTION_TYPES = new Set<string>(LEADERBOARD_VERIFICATION_ACTION_TYPES);

export function createInitialVerifiedRunState(
  gameState: GameState,
  options: {
    onlineEligible?: boolean;
    rulesetId?: string;
    maxTickDelta?: number;
  } = {},
): CliVerifiedRunState {
  return {
    status: options.onlineEligible ? "pending-genesis" : "local-only",
    genesis: {
      seed: gameState.seed,
      difficulty: gameState.difficulty,
      clientRunId: gameState.gameId,
      rulesetId: options.rulesetId ?? DEFAULT_VERIFIED_RUN_RULESET_ID,
    },
    cursor: null,
    pendingActions: [],
    maxTickDelta: options.maxTickDelta ?? DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA,
    lastErrorCode: null,
  };
}

export function createLegacyLocalOnlyVerifiedRunState(gameState: GameState): CliVerifiedRunState {
  return {
    ...createInitialVerifiedRunState(gameState, { onlineEligible: false }),
    status: "local-only",
  };
}

/**
 * Saves written before the allowance was raised carry the older, stricter
 * ceiling. The backend decides what it will actually verify, so lift a stale
 * value instead of stranding an in-progress run at the limit it was saved with.
 */
export function restoreVerifiedRunState(state: CliVerifiedRunState): CliVerifiedRunState {
  return state.maxTickDelta >= DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA
    ? state
    : { ...state, maxTickDelta: DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA };
}

export function createVerifiedRunController(initialState: CliVerifiedRunState): CliVerifiedRunController {
  let state = initialState;

  return {
    getState() {
      return state;
    },
    setState(nextState) {
      state = nextState;
    },
    update(updater) {
      state = updater(state);
      return state;
    },
  };
}

export function isVerificationAction(action: Action): action is LeaderboardVerificationAction {
  return VERIFICATION_ACTION_TYPES.has(action.type);
}

export function appendVerificationAction(state: CliVerifiedRunState, action: Action): CliVerifiedRunState {
  if (state.status === "local-only" || !isVerificationAction(action)) {
    return state;
  }

  return {
    ...state,
    status: state.cursor ? "sync-pending" : "pending-genesis",
    pendingActions: [...state.pendingActions, cloneVerificationAction(action)],
  };
}

/**
 * How many pending actions fit in one checkpoint. The server caps both the action count and the months one replay may
 * advance, so a long journal is sent in pieces. Months are over-estimated (the starting day of the month is unknown).
 */
export function getCheckpointActionCount(actions: readonly LeaderboardVerificationAction[]): number {
  let months = 0;
  let days = 0;
  let count = 0;

  for (const action of actions.slice(0, MAX_CHECKPOINT_ACTIONS)) {
    if (action.type === "Tick") {
      months += 1;
    } else if (action.type === "Subtick") {
      days += 1;
    }

    if (months + Math.ceil(days / DAYS_PER_TICK) > DEFAULT_VERIFIED_RUN_MAX_TICK_DELTA) {
      break;
    }
    count += 1;
  }

  return count;
}

export function buildVerifiedCheckpointSubmission(
  playerId: string,
  verification: CliVerifiedRunState,
  actionCount = verification.pendingActions.length,
): VerifiedRunCheckpointSubmission | null {
  if (verification.status === "local-only" || verification.pendingActions.length === 0) {
    return null;
  }

  return {
    playerId,
    clientRunId: verification.genesis.clientRunId,
    genesis: verification.cursor
      ? undefined
      : {
          seed: verification.genesis.seed,
          difficulty: verification.genesis.difficulty,
          rulesetId: verification.genesis.rulesetId,
        },
    parentHeadHash: verification.cursor?.headHash ?? null,
    actions: verification.pendingActions.slice(0, actionCount).map(cloneVerificationAction),
  };
}

export function acknowledgeVerifiedCheckpoint(
  verification: CliVerifiedRunState,
  response: VerifiedRunCheckpointResponse,
  submittedActionCount = verification.pendingActions.length,
): CliVerifiedRunState {
  // Actions journaled while the request was in flight stay pending.
  const pendingActions = verification.pendingActions.slice(submittedActionCount);

  return {
    ...verification,
    status: pendingActions.length > 0 ? "sync-pending" : "verified",
    cursor: {
      rootHash: response.rootHash,
      headHash: response.headHash,
      acknowledgedTick: response.gameMonth,
    },
    pendingActions,
    lastErrorCode: null,
    inFlightActionCount: undefined,
  };
}

export function markVerifiedRunSyncFailure(
  verification: CliVerifiedRunState,
  errorCode: string | null,
  gameState: Pick<GameState, "tick">,
  options: { trustRejection?: boolean } = {},
): CliVerifiedRunState {
  if (verification.status === "local-only") {
    return verification;
  }

  const rejected = options.trustRejection === true
    && errorCode !== null
    && UNRECOVERABLE_SYNC_ERROR_CODES.has(errorCode);

  if (rejected || getPendingTickDelta(verification, gameState) > verification.maxTickDelta) {
    return {
      ...verification,
      status: "local-only",
      lastErrorCode: errorCode,
    };
  }

  return {
    ...verification,
    status: verification.pendingActions.length > 0 ? "sync-pending" : verification.status,
    lastErrorCode: errorCode,
  };
}

export function getPendingTickDelta(
  verification: Pick<CliVerifiedRunState, "cursor">,
  gameState: Pick<GameState, "tick">,
): number {
  return gameState.tick - (verification.cursor?.acknowledgedTick ?? 0);
}

export function getLastEligibleGameMonth(
  verification: Pick<CliVerifiedRunState, "cursor" | "maxTickDelta">,
): number {
  return (verification.cursor?.acknowledgedTick ?? 0) + verification.maxTickDelta;
}

function cloneVerificationAction(action: LeaderboardVerificationAction): LeaderboardVerificationAction {
  return JSON.parse(JSON.stringify(action)) as LeaderboardVerificationAction;
}
