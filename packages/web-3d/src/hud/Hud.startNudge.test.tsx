import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { reduce } from "@datacenter-tycoon/game-logic";
import { beforeEach, describe, expect, it } from "vitest";
import { buildDatacenter, createTestGame, placeRack } from "../testing/gameStates";
import { HALL_DC } from "../scenes/hall/hallTestFixture.js";
import { Hud } from "./Hud.js";

beforeEach(() => {
  window.location.hash = "";
  window.localStorage?.clear?.();
});

function renderPausedHud() {
  const state = reduce(buildDatacenter(createTestGame(), "dc-hall"), { type: "SetSpeed", speed: 0 });
  const store = createGameStore(state);
  render(
    <StoreProvider store={store}>
      <Hud route={{ scene: "hall", datacenterId: HALL_DC }} projection="perspective" onProjectionChange={() => undefined} />
    </StoreProvider>,
  );
  return store;
}

describe("HUD first-rack nudge (new games start paused)", () => {
  it("shows the start-the-clock prompt inside the top panel after the first rack and Start runs the game", () => {
    const store = renderPausedHud();
    expect(screen.queryByTestId("start-timeline-nudge-start")).toBeNull();

    const slot = placeRack(store.getState(), HALL_DC, "C0", "first-rack").state.datacenters[0]!.placements[0]!;
    act(() => {
      store.dispatch({
        type: "PlaceRack",
        dcId: HALL_DC,
        specId: slot.specId,
        row: slot.row,
        position: slot.position,
        placementId: "first-rack" as typeof slot.id,
      });
    });

    const nudge = screen.getByTestId("start-timeline-nudge");
    expect(screen.getByTestId("hud-panel-top").contains(nudge)).toBe(true);
    expect(nudge.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTitle("1× speed").getAttribute("data-highlight")).toBe("true");

    fireEvent.click(screen.getByTestId("start-timeline-nudge-start"));
    expect(store.getState().game.speed).toBe(1);
    expect(screen.queryByTestId("start-timeline-nudge-start")).toBeNull();
  });

  it("can be dismissed without starting the clock", () => {
    const store = renderPausedHud();
    const slot = placeRack(store.getState(), HALL_DC, "C0", "first-rack").state.datacenters[0]!.placements[0]!;
    act(() => {
      store.dispatch({
        type: "PlaceRack",
        dcId: HALL_DC,
        specId: slot.specId,
        row: slot.row,
        position: slot.position,
        placementId: "first-rack" as typeof slot.id,
      });
    });
    fireEvent.click(screen.getByTestId("start-timeline-nudge-dismiss"));
    expect(screen.queryByTestId("start-timeline-nudge-start")).toBeNull();
    expect(store.getState().game.speed).toBe(0);
  });
});
