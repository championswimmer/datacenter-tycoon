import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { newGame } from "@datacenter-tycoon/game-logic";
import {
  createLoadedSession,
  getLatestSaveInfo,
  getSaveKey,
  invalidateSaveIndexCache,
  loadSave,
  writeSave,
} from "@datacenter-tycoon/web/store/persist";
import {
  getStoredPlayerIdentity,
  writeStoredPlayerIdentity,
} from "@datacenter-tycoon/web/store/playerIdentity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_INDEX_KEY, saveKeyFor, seedSave } from "../../e2e/support/saves.js";
import App from "../App.js";

/**
 * #161: the 2D client (`/`) and the 3D client (`/3d/`) are served from one origin, so they share one `localStorage`.
 * Both run the same `persist.ts` / `playerIdentity.ts` / `useAppSession` modules; these tests pin that contract:
 * a save and a player identity written by one client load in the other, and the e2e seeding helper matches `persist.ts`.
 */

vi.mock("../scene/SceneCanvas.js", () => ({
  default: () => <div data-testid="scene-canvas" />,
}));

beforeEach(() => {
  localStorage.clear();
  invalidateSaveIndexCache();
  window.location.hash = "";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("storage contract shared by the 2D and 3D clients (#161)", () => {
  it("the e2e seeding helper writes exactly the keys and format persist.ts reads", () => {
    const state = newGame(11, { playerName: "Seeded" });
    expect(saveKeyFor(state.gameId)).toBe(getSaveKey(state.gameId));

    const seeded = seedSave(state);
    localStorage.setItem(seeded.gameKey, seeded.gameJson);
    localStorage.setItem(seeded.indexKey, seeded.indexJson);
    expect(loadSave(state.gameId)?.gameId).toBe(state.gameId);

    // And the other way round: persist.ts writes the index under the key the helper uses.
    localStorage.clear();
    writeSave(state);
    expect(localStorage.getItem(SAVE_INDEX_KEY)).not.toBeNull();
    expect(localStorage.getItem(getSaveKey(state.gameId))).not.toBeNull();
  });

  it("3D-only preferences use their own namespaced keys, never the save or identity keys", async () => {
    const { CAMERA_PREFS_KEY } = await import("../engine/cameraPrefs.js");
    const { LOOK_SETTINGS_KEY } = await import("../look/lookSettings.js");
    for (const key of [CAMERA_PREFS_KEY, LOOK_SETTINGS_KEY]) {
      expect(key.startsWith("dctycoon.web3d.")).toBe(true);
      expect(key.startsWith("datacenter-tycoon:")).toBe(false);
    }
  });
});

describe("a game and identity written by the 2D client load in the 3D app", () => {
  it("shows the stored identity and the latest save, and Load Game opens that game", async () => {
    // What the 2D client leaves behind: a save (game + index) and a registered identity.
    const state = newGame(21, { playerName: "Ada 2D" });
    writeSave(state);
    writeStoredPlayerIdentity({ playerId: "player-2d", username: "ada_from_2d" });

    render(<App />);
    expect(screen.getByText("ada_from_2d")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /load game/i }));
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    // The 3D HUD shows the loaded game's company.
    await waitFor(() => expect(screen.getAllByText(/Ada 2D/).length).toBeGreaterThan(0));
  });
});

describe("a game and identity written by the 3D app load in the 2D client's modules", () => {
  it("a new 3D game is saved under the shared keys and createLoadedSession (the 2D load path) restores it", async () => {
    writeStoredPlayerIdentity({ playerId: "player-3d", username: "grace_from_3d" });
    render(<App />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /play|new game/i }));
    });
    await waitFor(() => expect(screen.getByTitle("Pause")).toBeTruthy());
    // Autosave writes on every non-tick action: pausing is one.
    fireEvent.click(screen.getByTitle("Pause"));

    // The session created by the 3D app wrote a save through persist.ts …
    const latest = getLatestSaveInfo();
    expect(latest).not.toBeNull();
    expect(localStorage.getItem(getSaveKey(latest!.gameId))).not.toBeNull();
    // … which the 2D client's load path reads back, along with the identity.
    const restored = createLoadedSession(latest!.gameId);
    expect(restored?.store.getState().gameId).toBe(latest!.gameId);
    restored?.stopAutosave();
    expect(getStoredPlayerIdentity()).toEqual({ playerId: "player-3d", username: "grace_from_3d" });
  });
});
