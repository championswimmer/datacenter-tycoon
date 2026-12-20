import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { selectDatacenterRackPowerSummary } from "@datacenter-tycoon/web/store/selectors";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { getHallOverlayMode, setHallOverlayMode } from "../../scenes/hall/hallOverlayStore.js";
import { HALL_DC, createHallState } from "../../scenes/hall/hallTestFixture.js";
import { Hud } from "../Hud.js";
import { HallOverlaySwitcher } from "./HallOverlaySwitcher.js";
import { hallOverlaySummary } from "./hallOverlaySummary.js";

afterEach(() => setHallOverlayMode("none"));

function renderSwitcher() {
  const state = createHallState({ racks: 10 });
  const store = createGameStore(state);
  const view = render(
    <StoreProvider store={store}>
      <HallOverlaySwitcher datacenterId={HALL_DC} />
    </StoreProvider>,
  );
  return { state, store, ...view };
}

describe("HallOverlaySwitcher (#139)", () => {
  it("offers every mode, marks the active one and starts in normal view", () => {
    renderSwitcher();
    for (const label of ["Normal", "Power", "Thermal", "Network", "Health"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Normal" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("hall-overlay-legend")).toBeNull();
  });

  it("switches the overlay mode store and shows a legend with the canonical readout", () => {
    const { state } = renderSwitcher();
    fireEvent.click(screen.getByRole("button", { name: "Power" }));
    expect(getHallOverlayMode()).toBe("power");
    expect(screen.getByRole("button", { name: "Power" }).getAttribute("aria-pressed")).toBe("true");
    const legend = screen.getByTestId("hall-overlay-legend");
    const summary = selectDatacenterRackPowerSummary(state, HALL_DC)!;
    // The same number the 2D PowerView prints for billed power.
    expect(legend.textContent).toContain(`${summary.billedPowerKw.toFixed(1)} kW`);
    expect(legend.textContent).toContain(`${summary.reservedPowerKw.toFixed(1)} kW reserved`);
    act(() => setHallOverlayMode("none"));
    expect(screen.queryByTestId("hall-overlay-legend")).toBeNull();
  });

  it("is part of the HUD only in the hall", () => {
    const store = createGameStore(createHallState({ racks: 4 }));
    const { rerender } = render(
      <StoreProvider store={store}>
        <Hud route={{ scene: "hall", datacenterId: HALL_DC }} />
      </StoreProvider>,
    );
    expect(screen.getByTestId("hall-overlay-switcher")).toBeTruthy();
    rerender(
      <StoreProvider store={store}>
        <Hud route={{ scene: "world" }} />
      </StoreProvider>,
    );
    expect(screen.queryByTestId("hall-overlay-switcher")).toBeNull();
  });
});

describe("hallOverlaySummary", () => {
  it("formats each mode and is empty without data", () => {
    const power = { reservedPowerKw: 10, idleBaselinePowerKw: 1, activePowerKw: 2, billedPowerKw: 3, activeRackCount: 1, idleRackCount: 2, repairingRackCount: 1, totalRackCount: 4 };
    const facts = { power, usage: { heatOutputBtuPerHr: 5000, bandwidthGbps: 40 }, effective: { coolingCapacityBtuPerHr: 10000, bandwidthGbps: 80 } };
    expect(hallOverlaySummary("power", facts)).toContain("3.0 kW of 10.0 kW");
    expect(hallOverlaySummary("thermal", facts)).toContain("50% used");
    expect(hallOverlaySummary("network", facts)).toContain("40 of 80 Gbps");
    expect(hallOverlaySummary("health", facts)).toContain("1 of 4 racks repairing");
    expect(hallOverlaySummary("none", facts)).toBe("");
    expect(hallOverlaySummary("power", { power: undefined, usage: undefined, effective: undefined })).toBe("");
  });
});
