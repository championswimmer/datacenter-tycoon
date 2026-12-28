import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { newGame } from "@datacenter-tycoon/game-logic";

import { createFakeRunHost } from "../test-utils/fake-run-host.js";
import { LeaderboardSubmissionError } from "./leaderboard.js";
import { LeaderboardSyncer, type LeaderboardSyncerOptions } from "./syncer.js";
import {
  appendVerificationAction,
  createInitialVerifiedRunState,
  getCheckpointActionCount,
  type CliVerifiedRunState,
  type VerifiedRunCheckpointSubmission,
} from "./verified-run.js";

const TARGET = { playerId: "player_123", serverUrl: "http://127.0.0.1:1", trustRejection: true };
const PROFILE = { serverUrl: TARGET.serverUrl, playerId: TARGET.playerId, username: "Acme" };

const TICK = { type: "Tick" } as const;
const SUBTICK = { type: "Subtick" } as const;

function accepted(gameMonth: number) {
  return {
    created: true,
    rootHash: "a".repeat(64),
    headHash: "b".repeat(64),
    gameMonth,
    metrics: {
      money: 1,
      cumulativeRevenue: 0,
      totalServers: 0,
      computeCapacity: 0,
      memoryCapacity: 0,
      storageCapacity: 0,
      gpuCapacity: 0,
    },
  };
}

function setup(
  patch: Partial<CliVerifiedRunState>,
  options: Partial<LeaderboardSyncerOptions> & { tick?: number } = {},
) {
  const submissions: VerifiedRunCheckpointSubmission[] = [];
  const persisted: CliVerifiedRunState[] = [];
  const clock = { tick: options.tick ?? 1 };
  const host = createFakeRunHost(
    { ...createInitialVerifiedRunState(newGame(1), { onlineEligible: true }), ...patch },
    () => clock.tick,
  );
  const syncer = new LeaderboardSyncer({
    host,
    profilePath: "unused",
    persist: async () => {
      persisted.push(host.getVerificationState());
    },
    readProfile: async () => PROFILE,
    minSubmissionSpacingMs: 0,
    ...options,
    submitRun: async (request, fetchImpl) => {
      submissions.push(request.submission);
      return options.submitRun ? await options.submitRun(request, fetchImpl) : accepted(clock.tick);
    },
  });
  return { host, syncer, submissions, persisted, clock };
}

test("checkpoints stay within the server's month and action limits", () => {
  assert.equal(getCheckpointActionCount(Array.from({ length: 40 }, () => TICK)), 15);
  assert.equal(getCheckpointActionCount(Array.from({ length: 1000 }, () => SUBTICK)), 450);
  assert.equal(
    getCheckpointActionCount(Array.from({ length: 2000 }, () => ({ type: "CancelContract" as const, contractId: "c" as never }))),
    1024,
  );
});

test("actions journaled while a submission is in flight stay pending", async () => {
  const { host, syncer } = setup({ pendingActions: [TICK] }, {
    submitRun: async () => {
      host.setVerificationState(appendVerificationAction(host.getVerificationState(), SUBTICK));
      return accepted(1);
    },
  });

  const outcome = await syncer.sync(TARGET);

  assert.equal(outcome.status, "submitted");
  assert.deepEqual(host.getVerificationState().pendingActions, [SUBTICK]);
  assert.equal(host.getVerificationState().status, "sync-pending");
});

test("a long journal is sent as consecutive checkpoints", async () => {
  const { host, syncer, submissions } = setup({ pendingActions: Array.from({ length: 40 }, () => TICK) }, { tick: 40 });

  await syncer.sync(TARGET);

  assert.deepEqual(submissions.map((submission) => submission.actions.length), [15, 15, 10]);
  assert.equal(submissions[0]?.parentHeadHash, null);
  assert.equal(submissions[1]?.parentHeadHash, "b".repeat(64));
  assert.equal(submissions[1]?.genesis, undefined);
  assert.equal(host.getVerificationState().status, "verified");
});

test("a retry after a lost response repeats the identical checkpoint", async () => {
  let attempts = 0;
  const { host, syncer, submissions, persisted } = setup({ pendingActions: [TICK] }, {
    submitRun: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new LeaderboardSubmissionError("timed out", { code: "NETWORK_ERROR" });
      }
      return accepted(1);
    },
  });

  await syncer.sync(TARGET);
  assert.equal(persisted[0]?.inFlightActionCount, 1, "saved before sending");
  host.setVerificationState(appendVerificationAction(host.getVerificationState(), SUBTICK));
  await syncer.sync(TARGET);

  assert.deepEqual(submissions[1], submissions[0]);
  assert.equal(host.getVerificationState().inFlightActionCount, undefined);
  assert.deepEqual(submissions[2]?.actions, [SUBTICK], "what came after it follows as the next checkpoint");
  assert.deepEqual(host.getVerificationState().pendingActions, []);
});

test("being rate limited is retried and never counts against the run", async () => {
  const { host, syncer, submissions } = setup({ pendingActions: [TICK] }, {
    tick: 100,
    submitRun: async () => {
      throw new LeaderboardSubmissionError("slow down", { code: "RATE_LIMITED", status: 429 });
    },
  });

  const outcome = await syncer.sync(TARGET);

  assert.equal(outcome.status, "failed");
  assert.equal(submissions.length, 4);
  assert.equal(host.getVerificationState().status, "sync-pending");
});

test("start submits a restored backlog", async () => {
  const { host, syncer } = setup({ pendingActions: [TICK] });

  syncer.start();
  await sleep(20);
  await syncer.stop();

  assert.equal(host.getVerificationState().status, "verified");
});

test("the running clock is synced without any command", async () => {
  const { host, syncer, submissions, clock } = setup({});

  syncer.start();
  host.setVerificationState(appendVerificationAction(host.getVerificationState(), TICK));
  clock.tick = 5;
  host.emitState();
  await sleep(1_200);
  await syncer.stop();

  assert.equal(submissions.length, 1);
});

test("a logged-out run stops journaling once it is past the allowance", async () => {
  const { host, syncer, submissions } = setup({ pendingActions: [TICK] }, { tick: 16, readProfile: async () => null });

  syncer.start();
  await sleep(20);
  await syncer.stop();

  assert.equal(submissions.length, 0);
  assert.equal(host.getVerificationState().status, "local-only");
  assert.equal(host.getVerificationState().lastErrorCode, "NOT_LOGGED_IN");
});
