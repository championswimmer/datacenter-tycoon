import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DATACENTER_CATALOG, FabricLinkError, newGame, REGION_CATALOG, reduce } from "@datacenter-tycoon/game-logic";
import type { DatacenterId, GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { RegionFabricSection } from "./RegionFabricSection.js";

const regionId = REGION_CATALOG.us_east!.id;
const IDS = ["dc-a", "dc-b", "dc-c"] as unknown as DatacenterId[];

/** Three garages in one region, all upgraded to fiber. */
function fiberState(): GameState {
  let state = newGame(42, { startingCash: 20_000_000 });
  for (const dcId of IDS) {
    state = reduce(state, { type: "BuildDatacenter", specId: DATACENTER_CATALOG.garage!.id, dcId, regionId });
    for (const targetNodeId of ["cat8", "fiber"]) {
      state = reduce(state, { type: "UpgradeDatacenter", dcId, trackId: "networkType", targetNodeId });
    }
  }
  return state;
}

function renderSection(state: GameState) {
  const store = createGameStore(state);
  render(
    <StoreProvider store={store}>
      <RegionFabricSection regionId={regionId} />
    </StoreProvider>,
  );
  return { store, members: () => store.getState().map.regions.find((r) => r.id === regionId)!.fabric?.memberDcIds ?? [] };
}

afterEach(cleanup);

describe("RegionFabricSection", () => {
  it("creates the fabric from two fiber sites, then connects a third", () => {
    const { members } = renderSection(fiberState());

    fireEvent.click(screen.getByRole("button", { name: /^Create fabric with/ }));
    expect(members()).toHaveLength(2);
    expect(screen.getByText("ACTIVE")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /to regional fabric$/ }));
    expect(members()).toHaveLength(3);
    expect(screen.getAllByText("LINKED")).toHaveLength(3);
  });

  it("disables linking and says what it costs when the cash is not there", () => {
    const state = fiberState();
    renderSection({ ...state, player: { ...state.player, cash: 0 } });

    expect(screen.getByRole("button", { name: /^Create fabric with/ })).toHaveProperty("disabled", true);
    expect(screen.getAllByText(/cash to create or extend the regional fabric/).length).toBeGreaterThan(0);
  });

  it("shows why a link was refused", () => {
    const { store } = renderSection(fiberState());
    vi.spyOn(store, "dispatch").mockImplementation(() => {
      throw new FabricLinkError("That link is not allowed.", {} as FabricLinkError["data"]);
    });

    fireEvent.click(screen.getByRole("button", { name: /^Create fabric with/ }));

    expect(screen.getByText("That link is not allowed.")).toBeTruthy();
  });
});
