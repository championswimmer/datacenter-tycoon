import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { requestRegionUtility } from "../../scenes/district/districtEvents.js";
import { createTestGame } from "../../testing/gameStates.js";
import { DistrictPanel } from "./DistrictPanel.js";

afterEach(cleanup);

describe("DistrictPanel — region utilities", () => {
  it("opens the upgrades a utility building asks for, in its own region only", () => {
    const state = createTestGame();
    const [here, elsewhere] = state.map.regions.map((region) => String(region.id));
    render(
      <StoreProvider store={createGameStore(state)}>
        <DistrictPanel regionId={here!} />
      </StoreProvider>,
    );

    act(() => requestRegionUtility(elsewhere!, "power"));
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => requestRegionUtility(here!, "network"));
    expect(screen.getByRole("dialog").textContent).toContain("NETWORK UPGRADES");

    fireEvent.click(screen.getByRole("button", { name: "Close upgrades" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
