import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DATACENTER_CATALOG, newGame, reduce } from "@datacenter-tycoon/game-logic";
import { nextDcId } from "../../store/ids.js";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { MapView } from "./MapView.js";

function Wrapper({ state = newGame(42) }: { state?: ReturnType<typeof newGame> }) {
  const store = createGameStore(state);
  return (
    <StoreProvider store={store}>
      <MapView />
    </StoreProvider>
  );
}

function upgradeDatacenterToFiber(state: ReturnType<typeof newGame>, dcId: ReturnType<typeof nextDcId>) {
  return reduce(
    reduce(state, {
      type: "UpgradeDatacenter",
      dcId,
      trackId: "networkType",
      targetNodeId: "cat8",
    }),
    {
      type: "UpgradeDatacenter",
      dcId,
      trackId: "networkType",
      targetNodeId: "fiber",
    },
  );
}

describe("MapView", () => {
  it("defaults to the map tab and lets players switch to the sortable region table tab", () => {
    render(<Wrapper />);

    expect(screen.getByRole("tab", { name: "Map view" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("GLOBAL FOOTPRINT")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Select region marker IAD — Ashburn, US East" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Select region row IAD — Ashburn, US East" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Table view" }));

    expect(screen.getByRole("tab", { name: "Table view" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("REGION ECONOMICS")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Select region row IAD — Ashburn, US East" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Select region marker IAD — Ashburn, US East" }),
    ).toBeNull();
  });

  it("keeps region selection and the region panel in sync when switching between tabs", () => {
    render(<Wrapper />);

    fireEvent.click(screen.getByRole("tab", { name: "Table view" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Select region row FRA — Frankfurt, EU Central" }),
    );

    expect(
      screen.getByRole("button", { name: "Select region row FRA — Frankfurt, EU Central" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByRole("heading", { name: "EU Central" })).toBeTruthy();
    expect(screen.getAllByText("FRA · Frankfurt")).toHaveLength(2);

    fireEvent.click(screen.getByRole("tab", { name: "Map view" }));

    expect(
      screen.getByRole("button", { name: "Select region marker FRA — Frankfurt, EU Central" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByRole("heading", { name: "EU Central" })).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Select region marker DXB — Dubai, ME Central" }),
    );

    expect(screen.getByRole("heading", { name: "ME Central" })).toBeTruthy();
    expect(screen.getAllByText("DXB · Dubai")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "BUILD HERE" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Table view" }));

    expect(
      screen.getByRole("button", { name: "Select region row DXB — Dubai, ME Central" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("creates a regional fabric from the region panel and updates the map subtitle", () => {
    let state = newGame(42, { startingCash: 8_000_000 });
    const dcA = nextDcId();
    const dcB = nextDcId();
    const firstRegionId = state.map.regions[0]!.id;

    for (const dcId of [dcA, dcB] as const) {
      state = reduce(state, {
        type: "BuildDatacenter",
        specId: DATACENTER_CATALOG.garage!.id,
        dcId,
        regionId: firstRegionId,
      });
      state = upgradeDatacenterToFiber(state, dcId);
    }

    render(<Wrapper state={state} />);

    fireEvent.click(screen.getByRole("tab", { name: "Table view" }));
    fireEvent.click(screen.getByRole("button", { name: "Select region row IAD — Ashburn, US East" }));
    fireEvent.click(screen.getByRole("button", { name: /Create fabric with Garage Datacenter and Garage Datacenter/i }));

    expect(screen.getByText(/1 active fabrics/)).toBeTruthy();
    expect(screen.getByText("ACTIVE")).toBeTruthy();
    expect(screen.getAllByText(/LINKED/).length).toBeGreaterThan(0);
  });

  it("opens the build modal with the tapped free lot preselected", () => {
    render(<Wrapper />);

    fireEvent.click(screen.getByRole("button", { name: "Select region marker IAD — Ashburn, US East" }));
    const lots = screen.getAllByRole("button", { name: /^Free lot .*select to build a datacenter on it$/ });
    const target = lots[4]!;
    const lotId = target.getAttribute("data-lot-id")!;
    fireEvent.click(target);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByLabelText("LOT") as HTMLSelectElement).value).toBe(lotId);

    // Cancelling and using "BUILD HERE" starts again from the default lot.
    fireEvent.click(screen.getByText("CANCEL"));
    fireEvent.click(screen.getByRole("button", { name: "BUILD HERE" }));
    expect((screen.getByLabelText("LOT") as HTMLSelectElement).value).not.toBe(lotId);
  });
});
