import { describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { DATACENTER_CATALOG, RACK_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "./gameStore.js";
import { StoreProvider } from "./storeContext.js";
import { nextDcId, nextRackPlacementId } from "./ids.js";
import { useFirstRackNudge, type FirstRackNudge } from "./useFirstRackNudge.js";

function withDatacenter(state: GameState): { state: GameState; dcId: ReturnType<typeof nextDcId> } {
  const dcId = nextDcId();
  return {
    dcId,
    state: reduce(state, {
      type: "BuildDatacenter",
      specId: DATACENTER_CATALOG["garage"]!.id,
      dcId,
      regionId: state.map.regions[0]!.id,
    }),
  };
}

function setup({ speed, racks }: { speed: number; racks: number }) {
  const built = withDatacenter(reduce(newGame(11, { playerName: "P" }), { type: "SetSpeed", speed }));
  let state = built.state;
  for (let position = 0; position < racks; position++) {
    state = reduce(state, {
      type: "PlaceRack",
      dcId: built.dcId,
      specId: RACK_CATALOG.C1!.id,
      row: 0,
      position,
      placementId: nextRackPlacementId(),
    });
  }
  const store = createGameStore(state);
  const latest: { current: FirstRackNudge | null } = { current: null };
  function Probe() {
    latest.current = useFirstRackNudge();
    return null;
  }
  const view = render(
    <StoreProvider store={store}>
      <Probe />
    </StoreProvider>,
  );
  const placeRack = (position: number) =>
    act(() => {
      store.dispatch({
        type: "PlaceRack",
        dcId: built.dcId,
        specId: RACK_CATALOG.C1!.id,
        row: 0,
        position,
        placementId: nextRackPlacementId(),
      });
    });
  return { store, view, nudge: () => latest.current!, placeRack };
}

describe("useFirstRackNudge", () => {
  it("fires when the first rack is placed while paused", () => {
    const { nudge, placeRack } = setup({ speed: 0, racks: 0 });
    expect(nudge().active).toBe(false);
    placeRack(0);
    expect(nudge().active).toBe(true);
  });

  it("does not fire on mount when racks already exist (a loaded save)", () => {
    const { nudge, placeRack } = setup({ speed: 0, racks: 2 });
    expect(nudge().active).toBe(false);
    placeRack(2);
    expect(nudge().active).toBe(false);
  });

  it("does not fire when the game is already running", () => {
    const { nudge, placeRack } = setup({ speed: 1, racks: 0 });
    placeRack(0);
    expect(nudge().active).toBe(false);
  });

  it("clears as soon as the game is unpaused, and does not come back on pause", () => {
    const { store, nudge, placeRack } = setup({ speed: 0, racks: 0 });
    placeRack(0);
    expect(nudge().active).toBe(true);
    act(() => store.dispatch({ type: "SetSpeed", speed: 2 }));
    expect(nudge().active).toBe(false);
    act(() => store.dispatch({ type: "SetSpeed", speed: 0 }));
    expect(nudge().active).toBe(false);
  });

  it("clears when dismissed and shows at most once", () => {
    const { nudge, placeRack } = setup({ speed: 0, racks: 0 });
    placeRack(0);
    expect(nudge().active).toBe(true);
    act(() => nudge().dismiss());
    expect(nudge().active).toBe(false);
    placeRack(1);
    expect(nudge().active).toBe(false);
  });
});
