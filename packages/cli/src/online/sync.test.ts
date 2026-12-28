import assert from "node:assert/strict";
import test from "node:test";

import { newGame } from "@datacenter-tycoon/game-logic";

import { parseArgv } from "../argv.js";
import type { CommandClient } from "../commands/common.js";
import { createFakeRunHost } from "../test-utils/fake-run-host.js";
import { LeaderboardSubmissionError } from "./leaderboard.js";
import { syncLeaderboardFromCommand } from "./sync.js";
import { LeaderboardSyncer, type LeaderboardSyncerOptions } from "./syncer.js";
import { createInitialVerifiedRunState, type CliVerifiedRunState } from "./verified-run.js";

const PROFILE = {
  serverUrl: "https://api.dctycoon.test",
  playerId: "player_123",
  username: "Acme Cloud",
};

function setup(
  submitRun: NonNullable<LeaderboardSyncerOptions["submitRun"]>,
  verificationPatch: Partial<CliVerifiedRunState> = {},
  tick = 2,
) {
  const snapshot = newGame(2);
  snapshot.tick = tick;
  const host = createFakeRunHost(
    { ...createInitialVerifiedRunState(snapshot, { onlineEligible: true }), ...verificationPatch },
    () => snapshot.tick,
  );
  const syncer = new LeaderboardSyncer({
    host,
    profilePath: "unused",
    persist: async () => undefined,
    submitRun,
    minSubmissionSpacingMs: 0,
  });
  const client: Pick<CommandClient, "query" | "control"> = {
    query: async (params) => (params.kind === "verification" ? host.getVerificationState() : snapshot),
    control: async (params) => {
      assert.equal(params.op, "sync-leaderboard");
      if (params.op !== "sync-leaderboard") {
        return { ok: true };
      }
      return { ok: true, sync: await syncer.sync(params.target) } as { ok: true };
    },
  };
  const sync = (args: string[] = ["tick", "1"]) => syncLeaderboardFromCommand(
    parseArgv(args),
    client,
    { onlineProfilePath: "/tmp/dct-config/online-profile.json" },
    { readProfile: async () => PROFILE },
  );
  return { host, sync };
}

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

test("syncLeaderboardFromCommand skips runs that have not progressed yet", async () => {
  const { sync } = setup(async () => {
    throw new Error("should not submit");
  }, {}, 0);

  const result = await sync();

  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "not_progressed");
});

test("syncLeaderboardFromCommand submits pending verified actions and then skips fully acknowledged runs", async () => {
  let submitCount = 0;
  const { sync } = setup(async () => {
    submitCount += 1;
    return accepted(2);
  }, { pendingActions: [{ type: "Tick" }] });

  const first = await sync();
  const second = await sync();

  assert.equal(first.status, "submitted");
  assert.equal(second.status, "skipped");
  assert.equal(second.reason, "already_verified");
  assert.equal(submitCount, 1);
});

test("a rejected run is reported as no longer ranked, then keeps saying so", async () => {
  const { host, sync } = setup(async () => {
    throw new LeaderboardSubmissionError("Replay rejected.", { code: "RUN_REPLAY_REJECTED", status: 409 });
  }, { pendingActions: [{ type: "Tick" }] });

  const first = await sync();
  const second = await sync();

  assert.equal(first.status, "warning");
  assert.match(first.message, /Replay rejected\. This run is now local-only and will not be ranked\./);
  assert.equal(host.getVerificationState().status, "local-only");
  assert.equal(second.status, "warning");
  assert.match(second.message, /RUN_REPLAY_REJECTED/);
});

test("a rejection by a one-off --server override does not cost the run its ranking", async () => {
  const { host, sync } = setup(async () => {
    throw new LeaderboardSubmissionError("Unknown head.", { code: "UNKNOWN_RUN_HEAD", status: 404 });
  }, { pendingActions: [{ type: "Tick" }] });

  const result = await sync(["tick", "1", "--server", "http://127.0.0.1:1"]);

  assert.equal(result.status, "warning");
  assert.match(result.message, /reconnect before month 15/);
  assert.equal(host.getVerificationState().status, "sync-pending");
});

test("a run that was never ranked is skipped quietly", async () => {
  const { sync } = setup(async () => accepted(1), { status: "local-only" });

  const result = await sync();

  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "local_only");
});
