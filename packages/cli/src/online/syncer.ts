import { submitLeaderboardRun, type LeaderboardSubmissionResult } from "./leaderboard.js";
import { readOnlineProfile } from "./profile.js";
import {
  acknowledgeVerifiedCheckpoint,
  buildVerifiedCheckpointSubmission,
  getCheckpointActionCount,
  getPendingTickDelta,
  markVerifiedRunSyncFailure,
  type CliVerifiedRunState,
  type VerifiedRunCheckpointSubmission,
} from "./verified-run.js";

/** The background sync sends a checkpoint at least this often in game months, as the web client does… */
const SUBMIT_EVERY_TICKS = 5;
/** …and at least this often in wall-clock time. */
const SUBMIT_INTERVAL_MS = 15_000;
/** A due background sync waits this long, so a command that just acted gets to submit (and report) it first. */
const BACKGROUND_DELAY_MS = 1_000;
/** The server accepts one submission per second. */
const MIN_SUBMISSION_SPACING_MS = 1_100;
const MAX_RATE_LIMIT_RETRIES = 3;
const STOP_TIMEOUT_MS = 2_000;

export interface LeaderboardSyncTarget {
  playerId: string;
  serverUrl: string;
  /** False for a one-off `--server` override: that server rejecting the run says nothing about its eligibility. */
  trustRejection: boolean;
}

export type LeaderboardSyncOutcome =
  | {
      status: "submitted";
      verification: CliVerifiedRunState;
      submission: VerifiedRunCheckpointSubmission;
      response: LeaderboardSubmissionResult;
    }
  | { status: "idle"; verification: CliVerifiedRunState }
  | { status: "failed"; verification: CliVerifiedRunState; message: string };

/** The parts of the daemon's `GameRuntime` the syncer works on. */
export interface VerifiedRunHost {
  getSnapshot(): { tick: number };
  getVerificationState(): CliVerifiedRunState;
  setVerificationState(state: CliVerifiedRunState): void;
  on(event: "state", listener: () => void): unknown;
  off(event: "state", listener: () => void): unknown;
}

export interface LeaderboardSyncerOptions {
  host: VerifiedRunHost;
  profilePath: string;
  persist: () => Promise<void>;
  submitRun?: typeof submitLeaderboardRun;
  readProfile?: typeof readOnlineProfile;
  minSubmissionSpacingMs?: number;
}

/**
 * The only thing in the daemon that submits checkpoints and moves the verified-run cursor. Commands ask it to sync;
 * it also syncs on its own, because the game clock journals actions whether or not any command is running.
 */
export class LeaderboardSyncer {
  private readonly options: Required<LeaderboardSyncerOptions>;
  private queue: Promise<unknown> = Promise.resolve();
  private lastSubmissionAt = 0;
  private lastAttemptTick = 0;
  private lastAttemptAt = 0;
  private delayTimer?: ReturnType<typeof setTimeout>;
  private intervalTimer?: ReturnType<typeof setInterval>;
  private backgroundRunning = false;
  private stopped = false;

  constructor(options: LeaderboardSyncerOptions) {
    this.options = {
      submitRun: submitLeaderboardRun,
      readProfile: readOnlineProfile,
      minSubmissionSpacingMs: MIN_SUBMISSION_SPACING_MS,
      ...options,
    };
  }

  start(): void {
    this.stopped = false;
    this.options.host.on("state", this.handleProgress);
    this.intervalTimer = setInterval(() => void this.syncInBackground(), SUBMIT_INTERVAL_MS);
    this.intervalTimer.unref();
    // A restored save may carry a backlog.
    void this.syncInBackground();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.options.host.off("state", this.handleProgress);
    clearInterval(this.intervalTimer);
    this.clearDelayTimer();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.queue,
      new Promise((resolve) => {
        timeout = setTimeout(resolve, STOP_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timeout);
  }

  /** Submits everything journaled so far. Calls are serialized. */
  sync(target: LeaderboardSyncTarget): Promise<LeaderboardSyncOutcome> {
    this.clearDelayTimer();
    const result = this.queue.then(() => this.submitPending(target));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async submitPending(target: LeaderboardSyncTarget): Promise<LeaderboardSyncOutcome> {
    const { host } = this.options;
    this.lastAttemptTick = host.getSnapshot().tick;
    this.lastAttemptAt = Date.now();

    // Only what is journaled now: with the clock running there is always more.
    let remaining = host.getVerificationState().pendingActions.length;
    let rateLimitRetries = 0;
    let submitted: Pick<Extract<LeaderboardSyncOutcome, { status: "submitted" }>, "submission" | "response"> | null = null;

    while (remaining > 0) {
      await this.waitForSubmissionSlot();
      const verification = host.getVerificationState();
      const actionCount = verification.inFlightActionCount
        ?? getCheckpointActionCount(verification.pendingActions.slice(0, remaining));
      const submission = buildVerifiedCheckpointSubmission(target.playerId, verification, actionCount);
      if (!submission || this.stopped) {
        break;
      }

      // Saved before sending, so a daemon that dies mid-request can repeat the identical checkpoint.
      host.setVerificationState({ ...verification, inFlightActionCount: actionCount });
      await this.options.persist();

      let response: LeaderboardSubmissionResult;
      try {
        response = await this.options.submitRun({ serverUrl: target.serverUrl, submission });
      } catch (error) {
        const code = error instanceof Error && "code" in error ? String((error as { code?: unknown }).code) : null;
        if (code === "RATE_LIMITED" && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          rateLimitRetries += 1;
          continue;
        }

        const current = host.getVerificationState();
        // Being throttled is not being offline, so it never counts against the run.
        host.setVerificationState(code === "RATE_LIMITED"
          ? { ...current, status: "sync-pending", lastErrorCode: code }
          : markVerifiedRunSyncFailure(current, code, host.getSnapshot(), target));
        await this.options.persist();
        return {
          status: "failed",
          verification: host.getVerificationState(),
          message: error instanceof Error ? error.message : String(error),
        };
      } finally {
        this.lastSubmissionAt = Date.now();
      }

      host.setVerificationState(acknowledgeVerifiedCheckpoint(host.getVerificationState(), response, actionCount));
      await this.options.persist();
      submitted = { submission, response };
      remaining -= actionCount;
    }

    const verification = host.getVerificationState();
    return submitted ? { status: "submitted", verification, ...submitted } : { status: "idle", verification };
  }

  private async waitForSubmissionSlot(): Promise<void> {
    const waitMs = this.lastSubmissionAt + this.options.minSubmissionSpacingMs - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  private readonly handleProgress = (): void => {
    const due = this.options.host.getSnapshot().tick - this.lastAttemptTick >= SUBMIT_EVERY_TICKS
      || Date.now() - this.lastAttemptAt >= SUBMIT_INTERVAL_MS;
    if (!due || this.delayTimer !== undefined) {
      return;
    }

    this.delayTimer = setTimeout(() => {
      this.delayTimer = undefined;
      void this.syncInBackground();
    }, BACKGROUND_DELAY_MS);
  };

  private async syncInBackground(): Promise<void> {
    const { host } = this.options;
    const verification = host.getVerificationState();
    if (this.backgroundRunning || verification.status === "local-only" || verification.pendingActions.length === 0) {
      return;
    }

    this.backgroundRunning = true;
    try {
      const profile = await this.options.readProfile(this.options.profilePath);
      if (profile) {
        await this.sync({ playerId: profile.playerId, serverUrl: profile.serverUrl, trustRejection: true });
      } else if (getPendingTickDelta(host.getVerificationState(), host.getSnapshot()) > verification.maxTickDelta) {
        // Logged out for longer than the server allows: stop journaling.
        host.setVerificationState({ ...host.getVerificationState(), status: "local-only", lastErrorCode: "NOT_LOGGED_IN" });
        await this.options.persist();
      }
    } catch {
      // Nothing to report to: the daemon has no terminal. The next command or interval tries again.
    } finally {
      this.backgroundRunning = false;
    }
  }

  private clearDelayTimer(): void {
    clearTimeout(this.delayTimer);
    this.delayTimer = undefined;
  }
}
