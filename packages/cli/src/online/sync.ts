import type { GameState } from "@datacenter-tycoon/game-logic";

import type { ParsedArgv } from "../argv.js";
import {
  getStringFlag,
  type CommandClient,
  type CommandPaths,
} from "../commands/common.js";
import type { SyncLeaderboardResult } from "../protocol/messages.js";
import type { LeaderboardSubmissionResult } from "./leaderboard.js";
import {
  getLastEligibleGameMonth,
  getPendingTickDelta,
  type CliVerifiedRunState,
  type VerifiedRunCheckpointSubmission,
} from "./verified-run.js";
import {
  readOnlineProfile,
  resolveOnlineTarget,
  type CliOnlineProfile,
  type ResolvedOnlineTarget,
} from "./profile.js";

export type CliOnlineSyncStatus = "submitted" | "warning" | "skipped";
export type CliOnlineSyncSkipReason =
  | "not_logged_in"
  | "disabled"
  | "not_progressed"
  | "already_verified"
  | "local_only";

export interface CliOnlineSyncResult {
  status: CliOnlineSyncStatus;
  message: string;
  reason?: CliOnlineSyncSkipReason;
  profile: CliOnlineProfile | null;
  target: ResolvedOnlineTarget;
  profilePath: string;
  submission?: VerifiedRunCheckpointSubmission;
  response?: LeaderboardSubmissionResult;
  verification?: CliVerifiedRunState;
}

export interface CliOnlineSyncDependencies {
  env?: NodeJS.ProcessEnv;
  readProfile?: typeof readOnlineProfile;
}

export async function syncLeaderboardFromCommand(
  parsed: ParsedArgv,
  client: Pick<CommandClient, "query" | "control">,
  paths: Pick<CommandPaths, "onlineProfilePath">,
  dependencies: CliOnlineSyncDependencies = {},
): Promise<CliOnlineSyncResult> {
  const env = dependencies.env ?? process.env;
  const readProfile = dependencies.readProfile ?? readOnlineProfile;
  let profile: CliOnlineProfile | null = null;
  let target: ResolvedOnlineTarget = { serverUrl: null, source: "disabled" };
  const result = (
    outcome: Pick<CliOnlineSyncResult, "status" | "message"> & Partial<CliOnlineSyncResult>,
  ): CliOnlineSyncResult => ({ profile, target, profilePath: paths.onlineProfilePath, ...outcome });
  const skipped = (
    reason: CliOnlineSyncSkipReason,
    message: string,
    verification?: CliVerifiedRunState,
  ) => result({ status: "skipped", reason, message, verification });

  try {
    profile = await readProfile(paths.onlineProfilePath);
    target = resolveOnlineTarget({
      flagServerUrl: getStringFlag(parsed, "--server"),
      profile,
      env,
    });

    if (!profile) {
      return skipped("not_logged_in", "Online sync skipped because no CLI online profile is configured.");
    }

    if (!target.serverUrl) {
      return skipped("disabled", "Online sync skipped because no server URL is configured.");
    }

    const snapshot = (await client.query({ kind: "snapshot" })) as GameState;
    const verification = (await client.query({ kind: "verification" })) as CliVerifiedRunState;

    if (verification.status === "local-only") {
      // A run that lost its ranking says so; one that never had it stays quiet.
      return verification.lastErrorCode
        ? result({
            status: "warning",
            message: `This run is local-only and will not be ranked: syncing it failed earlier (${verification.lastErrorCode}).`,
            verification,
          })
        : skipped(
            "local_only",
            "Online sync skipped because this run is local-only and is not eligible for the verified leaderboard.",
            verification,
          );
    }

    if (snapshot.tick <= 0 && verification.pendingActions.length === 0) {
      return skipped(
        "not_progressed",
        "Online sync skipped because the run has not progressed beyond the opening month yet.",
        verification,
      );
    }

    const alreadyVerified = "Online sync skipped because there are no pending verified actions to submit.";
    if (verification.pendingActions.length === 0) {
      return skipped("already_verified", alreadyVerified, verification);
    }

    // The daemon submits: it owns the journal, which keeps growing while the clock runs.
    const { sync } = (await client.control({
      op: "sync-leaderboard",
      target: {
        playerId: profile.playerId,
        serverUrl: target.serverUrl,
        trustRejection: target.serverUrl === profile.serverUrl,
      },
    })) as SyncLeaderboardResult;

    if (sync.status === "submitted") {
      const head = sync.response.headHash.slice(0, 12);
      return result({
        status: "submitted",
        message: sync.response.created
          ? `Submitted verified leaderboard checkpoint ${head}.`
          : `Advanced verified leaderboard checkpoint ${head}.`,
        submission: sync.submission,
        response: sync.response,
        verification: sync.verification,
      });
    }

    if (sync.status === "failed") {
      const current = (await client.query({ kind: "snapshot" })) as GameState;
      const followUp = sync.verification.status === "local-only"
        ? "This run is now local-only and will not be ranked."
        : `(${getPendingTickDelta(sync.verification, current)} months pending; reconnect before month ${getLastEligibleGameMonth(sync.verification)})`;
      return result({ status: "warning", message: `${sync.message} ${followUp}`, verification: sync.verification });
    }

    return skipped("already_verified", alreadyVerified, sync.verification);
  } catch (error) {
    // Online trouble never fails the gameplay command that triggered the sync.
    return result({ status: "warning", message: error instanceof Error ? error.message : String(error) });
  }
}

export function appendOnlineSyncToCommandResult<TData>(
  text: string,
  data: TData,
  sync: CliOnlineSyncResult,
  options: { includeSkipped?: boolean } = {},
): { text: string; data: TData | { result: TData; onlineSync: CliOnlineSyncResult } } {
  const note = formatOnlineSyncNote(sync, options);
  return {
    text: note ? `${text}\n${note}` : text,
    data: attachOnlineSyncData(data, sync, options),
  };
}

export function formatOnlineSyncNote(
  sync: CliOnlineSyncResult,
  options: { includeSkipped?: boolean } = {},
): string | null {
  if (sync.status === "submitted") {
    return `Online sync: ${sync.message}`;
  }

  if (sync.status === "warning") {
    return `Online sync warning: ${sync.message}`;
  }

  if (options.includeSkipped) {
    return `Online sync: ${sync.message}`;
  }

  return null;
}

function attachOnlineSyncData<TData>(
  data: TData,
  sync: CliOnlineSyncResult,
  options: { includeSkipped?: boolean },
): TData | { result: TData; onlineSync: CliOnlineSyncResult } {
  if (sync.status === "skipped" && !options.includeSkipped) {
    return data;
  }

  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    return {
      ...(data as Record<string, unknown>),
      onlineSync: sync,
    } as TData;
  }

  return {
    result: data,
    onlineSync: sync,
  };
}
