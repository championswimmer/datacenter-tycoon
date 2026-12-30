import { beforeEach, describe, expect, it, vi } from "vitest";
import { newGame } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../store/gameStore.js";
import {
  createInitialVerifiedRunState,
  createVerifiedRunController,
} from "../online/verified-run.js";
import type { StoreSession } from "../store/persist.js";

const persistMocks = vi.hoisted(() => ({
  writeSaveDataAndVerify: vi.fn<() => Promise<boolean>>(),
}));

vi.mock("../store/persist.js", () => ({
  writeSaveDataAndVerify: persistMocks.writeSaveDataAndVerify,
}));

import {
  buildClientHandoffUrl,
  consumeClientHandoff,
  handoffSession,
  readClientHandoffGameId,
} from "./clientHandoff.js";

beforeEach(() => {
  persistMocks.writeSaveDataAndVerify.mockReset().mockResolvedValue(true);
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

  it("verifies the snapshot before stopping the live session and navigating", async () => {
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
    let releaseVerification!: (durable: boolean) => void;
    persistMocks.writeSaveDataAndVerify.mockReturnValue(new Promise<boolean>((resolve) => {
      releaseVerification = resolve;
    }));

    window.history.replaceState(null, "", "/2d/#/dc/dc-1/floor");
    const switching = handoffSession(session, "/", "3d", navigate);

    expect(persistMocks.writeSaveDataAndVerify).toHaveBeenCalledWith({
      state,
      verification: verification.getState(),
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(stopAutosave).not.toHaveBeenCalled();

    releaseVerification(true);
    await switching;
    expect(stopAutosave).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(
      `/?dct-resume-v1=${encodeURIComponent(state.gameId)}#/dc/dc-1/floor`,
    );
  });

  it.each(["write failure", "quota-style failure"])("does not navigate on a %s", async () => {
    const base = newGame(78);
    const state = { ...base, game: { ...base.game, speed: 1 as const } };
    const verification = createVerifiedRunController(createInitialVerifiedRunState(state));
    const session: StoreSession = {
      store: createGameStore(state),
      verification,
      stopAutosave: vi.fn(),
      isFreshStart: false,
    };
    const navigate = vi.fn();
    persistMocks.writeSaveDataAndVerify.mockResolvedValue(false);

    await expect(handoffSession(session, "/", "3d", navigate)).rejects.toThrow(/could not be saved/i);
    expect(navigate).not.toHaveBeenCalled();
    expect(session.stopAutosave).not.toHaveBeenCalled();
    expect(session.store.getState().game.speed).toBe(1);
  });

  it("restores the running session when verification itself throws", async () => {
    const base = newGame(79);
    const state = { ...base, game: { ...base.game, speed: 2 as const } };
    const session: StoreSession = {
      store: createGameStore(state),
      verification: createVerifiedRunController(createInitialVerifiedRunState(state)),
      stopAutosave: vi.fn(),
      isFreshStart: false,
    };
    const navigate = vi.fn();
    persistMocks.writeSaveDataAndVerify.mockRejectedValue(new Error("storage failed"));

    await expect(handoffSession(session, "/", "3d", navigate)).rejects.toThrow(/could not be saved/i);
    expect(session.store.getState().game.speed).toBe(2);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("reads and consumes only the explicit resume marker", () => {
    window.history.replaceState(null, "", "/?dct-resume-v1=game-9&quality=low#/world");
    expect(readClientHandoffGameId()).toBe("game-9");

    consumeClientHandoff();
    expect(window.location.search).toBe("?quality=low");
    expect(window.location.hash).toBe("#/world");
  });
});
