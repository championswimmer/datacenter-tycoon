import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  parseVerifiedRunCheckpointSubmission,
} from "./validation.js";
import { LeaderboardValidationError } from "./types.js";

test("parseVerifiedRunCheckpointSubmission parses a valid genesis checkpoint", () => {
  const submission = parseVerifiedRunCheckpointSubmission({
    playerId: "player_123",
    clientRunId: "run-1",
    genesis: {
      seed: 42,
      difficulty: "easy",
      rulesetId: "leaderboard-ruleset-v1",
    },
    parentHeadHash: null,
    actions: [
      { type: "BuildDatacenter", specId: "garage", dcId: "dc-1", regionId: "region-1" },
      { type: "Tick" },
    ],
  });

  assert.equal(submission.clientRunId, "run-1");
  assert.equal(submission.genesis?.seed, 42);
  assert.equal(submission.parentHeadHash, null);
  assert.equal(submission.actions.length, 2);
});

test("parseVerifiedRunCheckpointSubmission rejects legacy summary fields", () => {
  assert.throws(
    () =>
      parseVerifiedRunCheckpointSubmission({
        playerId: "player_123",
        clientRunId: "run-2",
        parentHeadHash: null,
        actions: [],
        metrics: { money: 1 },
        gameMonth: 1,
      }),
    (error: unknown) => {
      assert.ok(error instanceof LeaderboardValidationError);
      assert.match(error.message, /Unsupported field\(s\): metrics, gameMonth/);
      return true;
    },
  );
});

test("parseVerifiedRunCheckpointSubmission rejects unsupported action types", () => {
  assert.throws(
    () =>
      parseVerifiedRunCheckpointSubmission({
        playerId: "player_123",
        clientRunId: "run-3",
        parentHeadHash: null,
        actions: [{ type: "SetPaused", paused: true }],
      }),
    (error: unknown) => {
      assert.ok(error instanceof LeaderboardValidationError);
      assert.match(error.message, /unsupported/i);
      return true;
    },
  );
});

test("parseVerifiedRunCheckpointSubmission rejects malformed parent hashes", () => {
  assert.throws(
    () =>
      parseVerifiedRunCheckpointSubmission({
        playerId: "player_123",
        clientRunId: "run-4",
        parentHeadHash: "abc",
        actions: [],
      }),
    (error: unknown) => {
      assert.ok(error instanceof LeaderboardValidationError);
      assert.match(error.message, /parentHeadHash/);
      return true;
    },
  );
});

test("parseVerifiedRunCheckpointSubmission rejects extra action fields", () => {
  assert.throws(
    () =>
      parseVerifiedRunCheckpointSubmission({
        playerId: "player_123",
        clientRunId: "run-5",
        parentHeadHash: null,
        actions: [{ type: "Tick", bogus: true }],
      }),
    (error: unknown) => {
      assert.ok(error instanceof LeaderboardValidationError);
      assert.match(error.message, /Unsupported field/);
      return true;
    },
  );
});

test("parseVerifiedRunCheckpointSubmission treats BuildDatacenter.lotId as optional", () => {
  const base = { playerId: "player_123", clientRunId: "run-lot", parentHeadHash: null };
  const build = { type: "BuildDatacenter", specId: "garage", dcId: "dc-1", regionId: "us_east" };

  const withLot = parseVerifiedRunCheckpointSubmission({ ...base, actions: [{ ...build, lotId: "us_east:1:2" }] });
  assert.deepEqual(withLot.actions[0], { ...build, lotId: "us_east:1:2" });

  const withoutLot = parseVerifiedRunCheckpointSubmission({ ...base, actions: [build] });
  assert.equal("lotId" in withoutLot.actions[0]!, false);

  assert.throws(
    () => parseVerifiedRunCheckpointSubmission({ ...base, actions: [{ ...build, lotId: null }] }),
    (error: unknown) => error instanceof LeaderboardValidationError && /lotId must be a string/.test(error.message),
  );
  assert.throws(
    () => parseVerifiedRunCheckpointSubmission({ ...base, actions: [{ type: "CancelContract", contractId: "c", lotId: "x" }] }),
    (error: unknown) => error instanceof LeaderboardValidationError && /Unsupported field\(s\): lotId/.test(error.message),
  );
});
