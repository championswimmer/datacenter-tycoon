import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newGame, REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { RegionUtilityModal } from "./RegionUtilityModal.js";

const regionId = REGION_CATALOG.us_east!.id;

function open(category: "power" | "network", startingCash = 5_000_000) {
  const store = createGameStore(newGame(42, { startingCash }));
  const onClose = vi.fn();
  render(
    <StoreProvider store={store}>
      <RegionUtilityModal regionId={regionId} category={category} onClose={onClose} />
    </StoreProvider>,
  );
  return { store, onClose, region: () => store.getState().map.regions.find((r) => r.id === regionId)! };
}

afterEach(cleanup);

describe("RegionUtilityModal", () => {
  it("offers the power tracks and buys the next grid level", () => {
    const { store, region } = open("power");
    const before = region().totalPowerAvailable;

    const grid = screen.getByTestId("region-upgrade-gridCapacity");
    expect(screen.getByTestId("region-upgrade-powerTariff")).toBeTruthy();
    expect(screen.queryByTestId("region-upgrade-carrierPeering")).toBeNull();

    fireEvent.click(within(grid).getByRole("button", { name: /^Buy Substation tie-in/ }));

    expect(region().totalPowerAvailable).toBe(before + 1_000);
    expect(store.getState().player.cash).toBe(5_000_000 - 600_000);
    expect(within(grid).getByText("Level 1 / 3")).toBeTruthy();
  });

  it("offers carrier peering and the regional fabric at the network exchange", () => {
    open("network");

    expect(screen.getByTestId("region-upgrade-carrierPeering")).toBeTruthy();
    expect(screen.queryByTestId("region-upgrade-gridCapacity")).toBeNull();
    expect(screen.getByText("REGIONAL FABRIC")).toBeTruthy();
  });

  it("says why a purchase was refused", () => {
    const { store } = open("network");
    vi.spyOn(store, "dispatch").mockImplementation(() => {
      throw new Error("Not today.");
    });

    fireEvent.click(screen.getByRole("button", { name: /^Buy Carrier hotel/ }));

    expect(screen.getByRole("alert").textContent).toBe("Not today.");
  });

  it("shows a fully bought track as such and closes on a backdrop click", () => {
    const { onClose } = open("network", 10_000_000);
    for (let level = 0; level < 3; level += 1) fireEvent.click(screen.getByRole("button", { name: /^Buy / }));

    expect(screen.getByText("Fully upgraded")).toBeTruthy();
    fireEvent.click(screen.getByRole("presentation"));
    expect(onClose).toHaveBeenCalled();
  });

  it("disables what the player cannot afford and closes on Escape", () => {
    const { onClose } = open("network", 1_000);

    expect(screen.getByRole("button", { name: /^Buy Carrier hotel/ })).toHaveProperty("disabled", true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
