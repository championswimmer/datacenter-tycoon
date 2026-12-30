import { beforeEach, describe, expect, it, vi } from "vitest";
import { newGame } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../store/gameStore.js";
import {
  createInitialVerifiedRunState,
  createVerifiedRunController,
} from "../online/verified-run.js";
import type { StoreSession } from "../store/persist.js";

const persistMocks = vi.hoisted(() => ({
  writeSaveData: vi.fn(),
  flushSaves: vi.fn<() => Promise<void>>(),
}));

vi.mock("../store/persist.js", () => ({
  writeSaveData: persistMocks.writeSaveData,
  flushSaves: persistMocks.flushSaves,
}));

import {
  buildClientHandoffUrl,
  consumeClientHandoff,
  handoffSession,
  readClientHandoffGameId,
} from "./clientHandoff.js";

beforeEach(() => {
  persistMocks.writeSaveData.mockReset();
  persistMocks.flushSaves.mockReset().mockResolvedValue(undefined);
  window.history.replaceState(null, "", "/");
});

describe("client handoff", () => {
  it("names the exact game and preserves a compatible datacenter hash", () => {
    expect(buildClientHandoffUrl("/", "game one", "#/dc/dc-1/floor", "3d"))
      .toBe("/?dct-resume-v1=game%20one#/dc/dc-1/floor");
    expect(buildClientHandoffUrl("/2d/", "game-2", "#/region/nyc", "2d"))
      .toBe("/2d/?dct-resume-v1=game-2#/map");
    expect(buildClientHandoffUrl("/", "game-3", "#/map", "3d"))
      .toBe("/?dct-resume-v1=game-3#/world");
  });

  it("snapshots and stops the live session before flushing and navigating", async () => {
    const state = newGame(77, { playerName: "Handoff" });
    const verification = createVerifiedRunController(createInitialVerifiedRunState(state));
    const stopAutosave = vi.fn();
    const session: StoreSession = {
      store: createGameStore(state),
      verification,
      stopAutosave,
      isFreshStart: false,
    };
    const navigate = vi.fn();
    let releaseFlush!: () => void;
    persistMocks.flushSaves.mockReturnValue(new Promise<void>((resolve) => {
      releaseFlush = resolve;
    }));

    window.history.replaceState(null, "", "/2d/#/dc/dc-1/floor");
    const switching = handoffSession(session, "/", "3d", navigate);

    expect(stopAutosave).toHaveBeenCalledTimes(1);
    expect(persistMocks.writeSaveData).toHaveBeenCalledWith({
      state,
      verification: verification.getState(),
    });
    expect(navigate).not.toHaveBeenCalled();

    releaseFlush();
    await switching;
    expect(navigate).toHaveBeenCalledWith(
      `/?dct-resume-v1=${encodeURIComponent(state.gameId)}#/dc/dc-1/floor`,
    );
  });

  it("reads and consumes only the explicit resume marker", () => {
    window.history.replaceState(null, "", "/?dct-resume-v1=game-9&quality=low#/world");
    expect(readClientHandoffGameId()).toBe("game-9");

    consumeClientHandoff();
    expect(window.location.search).toBe("?quality=low");
    expect(window.location.hash).toBe("#/world");
  });
});
