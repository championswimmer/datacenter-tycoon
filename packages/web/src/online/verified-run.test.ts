import { describe, expect, it } from "vitest";
import { newGame } from "@datacenter-tycoon/game-logic";
import {
  createInitialVerifiedRunState,
  markVerifiedRunSyncFailure,
} from "./verified-run.js";

describe("verified run sync failures", () => {
  it("keeps transient failures retryable", () => {
    const state = newGame(1);
    const verification = createInitialVerifiedRunState(state, { onlineEligible: true });

    expect(markVerifiedRunSyncFailure(verification, "RATE_LIMITED", state).status)
      .toBe("pending-genesis");
  });

  it("makes replay conflicts local-only immediately", () => {
    const state = newGame(1);
    const verification = {
      ...createInitialVerifiedRunState(state, { onlineEligible: true }),
      pendingActions: [{ type: "Subtick" as const }],
    };

    expect(markVerifiedRunSyncFailure(verification, "RUN_REPLAY_REJECTED", state))
      .toMatchObject({
        status: "local-only",
        lastErrorCode: "RUN_REPLAY_REJECTED",
        pendingActions: [{ type: "Subtick" }],
      });
  });
});
