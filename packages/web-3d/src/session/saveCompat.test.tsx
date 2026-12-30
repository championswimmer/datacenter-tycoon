import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { newGame } from "@datacenter-tycoon/game-logic";
import { IDBFactory } from "fake-indexeddb";
import {
  createLoadedSession,
  flushSaves,
  getLatestSaveInfo,
  getSaveKey,
  loadSave,
  resetPersistenceForTests,
  SAVE_INDEX_KEY as PERSIST_SAVE_INDEX_KEY,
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
 * The 3D client (`/`) and the explicit 2D client (`/2d/`) are served from one origin, so they share one IndexedDB (game saves,
 * #50) and one `localStorage` (identity and other small preferences). Both run the same `persist.ts` / `playerIdentity.ts` /
 * `useAppSession` modules; these tests pin that contract: a save and a player identity written by one client load in the
 * other, and the e2e seeding helper (which writes the pre-#50 localStorage format) is still migrated and read by `persist.ts`.
 */

vi.mock("../scene/SceneCanvas.js", () => ({
  default: () => <div data-testid="scene-canvas" />,
}));

/** A page load: the module-level storage handles are gone, IndexedDB and localStorage remain. */
async function reloadPage(): Promise<void> {
  await resetPersistenceForTests();
}

beforeEach(async () => {
  await resetPersistenceForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("storage contract shared by the 2D and 3D clients (#161)", () => {
  it("the e2e seeding helper writes exactly the keys and format persist.ts migrates and reads", async () => {
    const state = newGame(11, { playerName: "Seeded" });
    expect(saveKeyFor(state.gameId)).toBe(getSaveKey(state.gameId));
    expect(SAVE_INDEX_KEY).toBe(PERSIST_SAVE_INDEX_KEY);

    const seeded = seedSave(state);
    localStorage.setItem(seeded.gameKey, seeded.gameJson);
    localStorage.setItem(seeded.indexKey, seeded.indexJson);
    // First load after the helper seeded localStorage: the migration moves it to IndexedDB and persist.ts reads it there.
    expect((await loadSave(state.gameId))?.gameId).toBe(state.gameId);
    expect(localStorage.getItem(seeded.gameKey)).toBeNull();
    expect(getLatestSaveInfo()?.gameId).toBe(state.gameId);
  });

  it("persist.ts writes game saves to IndexedDB, not localStorage", async () => {
    const state = newGame(12, { playerName: "Written" });
    writeSave(state);
    await flushSaves();

    expect(localStorage.getItem(getSaveKey(state.gameId))).toBeNull();
    expect(localStorage.getItem(SAVE_INDEX_KEY)).toBeNull();
    await reloadPage();
    expect((await loadSave(state.gameId))?.gameId).toBe(state.gameId);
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
    await flushSaves();
    writeStoredPlayerIdentity({ playerId: "player-2d", username: "ada_from_2d" });
    // The 3D client is a separate page load on the same origin.
    await reloadPage();

    render(<App />);
    expect(screen.getByText("ada_from_2d")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: /load game/i }));
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    // The 3D HUD shows the loaded game's company.
    await waitFor(() => expect(screen.getAllByText(/Ada 2D/).length).toBeGreaterThan(0));
  });

  it("automatically resumes the exact game in an active-client handoff", async () => {
    const state = newGame(29, { playerName: "Resumed 2D" });
    writeSave(state);
    await flushSaves();
    await reloadPage();
    window.history.replaceState(null, "", `/?dct-resume-v1=${state.gameId}#/dc/missing`);

    render(<App />);

    expect(await screen.findByTestId("scene-canvas")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/Resumed 2D/).length).toBeGreaterThan(0));
    expect(window.location.search).toBe("");
  });
});

describe("a game and identity written by the 3D app load in the 2D client's modules", () => {
  it("a new 3D game is saved under the shared keys and createLoadedSession (the 2D load path) restores it", async () => {
    writeStoredPlayerIdentity({ playerId: "player-3d", username: "grace_from_3d" });
    render(<App />);
    const playButton = await screen.findByRole("button", { name: /play|new game/i });

    await act(async () => {
      fireEvent.click(playButton);
    });
    await waitFor(() => expect(screen.getByTitle("Pause")).toBeTruthy());
    // Autosave writes on every non-tick action: pausing is one.
    fireEvent.click(screen.getByTitle("Pause"));

    // The session created by the 3D app wrote a save through persist.ts (into IndexedDB) …
    await flushSaves();
    const latest = getLatestSaveInfo();
    expect(latest).not.toBeNull();
    expect(localStorage.getItem(getSaveKey(latest!.gameId))).toBeNull();
    // … which the 2D client's load path reads back after a page load, along with the identity.
    await reloadPage();
    const restored = await createLoadedSession(latest!.gameId);
    expect(restored?.store.getState().gameId).toBe(latest!.gameId);
    restored?.stopAutosave();
    expect(getStoredPlayerIdentity()).toEqual({ playerId: "player-3d", username: "grace_from_3d" });
  });
});
