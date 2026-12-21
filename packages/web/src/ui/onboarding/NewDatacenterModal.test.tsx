import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { defaultLotForNewDatacenter, availableRegionLots, newGame } from "@datacenter-tycoon/game-logic";
import type { RegionId } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { NewDatacenterModal } from "./NewDatacenterModal.js";

function Wrapper({
  state = newGame(42),
  onClose = () => {},
  regionId = state.map.regions[0]!.id as RegionId,
}: {
  state?: ReturnType<typeof newGame>;
  onClose?: () => void;
  regionId?: RegionId;
}) {
  const store = createGameStore(state);
  return (
    <StoreProvider store={store}>
      <NewDatacenterModal onClose={onClose} regionId={regionId} />
    </StoreProvider>
  );
}

describe("NewDatacenterModal", () => {
  it("renders the modal title", () => {
    render(<Wrapper />);
    expect(screen.getByText("BUILD DATACENTER")).toBeTruthy();
  });

  it("shows all three catalog entries", () => {
    render(<Wrapper />);
    expect(screen.getByText("Garage Datacenter")).toBeTruthy();
    expect(screen.getByText("Warehouse Datacenter")).toBeTruthy();
    expect(screen.getByText("Hyperscale Campus")).toBeTruthy();
  });

  it("shows the player's budget", () => {
    render(<Wrapper />);
    // Starting cash is $2.5M; budget line should appear
    expect(screen.getByText("Budget:")).toBeTruthy();
  });

  it("shows AFFORDABLE badge on affordable specs", () => {
    render(<Wrapper />);
    // Starting cash $2.5M: Garage ($250K) and Warehouse ($1.4M) are affordable
    const affordBadges = screen.getAllByText("✓ AFFORDABLE");
    expect(affordBadges.length).toBeGreaterThanOrEqual(1);
  });

  it("shows InsufficientFunds badge on Hyperscale (costs $18M, only $2.5M available)", () => {
    render(<Wrapper />);
    // Hyperscale costs $18M; starting cash $2.5M → shortfall $15.5M
    const badges = screen.getAllByRole("status");
    expect(badges.length).toBeGreaterThan(0);
  });

  it("BUILD button is disabled when unaffordable spec is selected", () => {
    render(<Wrapper />);
    // Click the Hyperscale card (unaffordable)
    const hyperscaleCard = screen.getByText("Hyperscale Campus").closest("button")!;
    fireEvent.click(hyperscaleCard);
    const buildBtn = screen.getByRole("button", { name: /BUILD/i });
    expect(buildBtn).toHaveProperty("disabled", true);
  });

  it("BUILD button is enabled when affordable spec is selected", () => {
    render(<Wrapper />);
    // Garage is affordable by default (selected on mount)
    const buildBtn = screen.getByRole("button", { name: /BUILD/i });
    expect(buildBtn).toHaveProperty("disabled", false);
  });

  it("calls onClose when CANCEL is clicked", () => {
    const onClose = vi.fn();
    render(<Wrapper onClose={onClose} />);
    fireEvent.click(screen.getByText("CANCEL"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("calls onClose when ✕ is clicked", () => {
    const onClose = vi.fn();
    render(<Wrapper onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("Close modal"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("calls onClose when backdrop is clicked", () => {
    const onClose = vi.fn();
    const { container } = render(<Wrapper onClose={onClose} />);
    const backdrop = container.querySelector("[role='presentation']")!;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("dispatches BuildDatacenter and closes modal on BUILD click", () => {
    const onClose = vi.fn();
    // Use a store we can inspect
    const state = newGame(42);
    const store = createGameStore(state);
    const firstRegionId = state.map.regions[0]!.id as RegionId;
    render(
      <StoreProvider store={store}>
        <NewDatacenterModal onClose={onClose} regionId={firstRegionId} />
      </StoreProvider>,
    );
    // Garage is selected by default (affordable, cheapest)
    const buildBtn = screen.getByRole("button", { name: /BUILD/i });
    fireEvent.click(buildBtn);
    // A new datacenter should have been added to state
    expect(store.getState().datacenters).toHaveLength(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("selecting a card updates the BUILD button price label", () => {
    render(<Wrapper />);
    // Click Warehouse card
    fireEvent.click(screen.getByText("Warehouse Datacenter").closest("button")!);
    // BUILD button should show $1.4M
    expect(screen.getByRole("button", { name: /BUILD.*1\.40M/i })).toBeTruthy();
  });

  it("has role=dialog on the panel", () => {
    render(<Wrapper />);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("preselects the default lot and dispatches BuildDatacenter with it", () => {
    const state = newGame(42);
    const store = createGameStore(state);
    const regionId = state.map.regions[0]!.id as RegionId;
    render(
      <StoreProvider store={store}>
        <NewDatacenterModal onClose={() => {}} regionId={regionId} />
      </StoreProvider>,
    );
    const select = screen.getByLabelText("LOT") as HTMLSelectElement;
    const defaultLot = defaultLotForNewDatacenter(state, regionId)!;
    expect(select.value).toBe(defaultLot.id);

    fireEvent.click(screen.getByRole("button", { name: /BUILD —/i }));
    expect(store.getState().datacenters[0]!.lotId).toBe(defaultLot.id);
  });

  it("uses the lotId prop as the preselected lot and builds on it", () => {
    const state = newGame(42);
    const store = createGameStore(state);
    const regionId = state.map.regions[0]!.id as RegionId;
    const lot = availableRegionLots(state, regionId)[5]!;
    render(
      <StoreProvider store={store}>
        <NewDatacenterModal onClose={() => {}} regionId={regionId} lotId={lot.id} />
      </StoreProvider>,
    );
    expect((screen.getByLabelText("LOT") as HTMLSelectElement).value).toBe(lot.id);
    fireEvent.click(screen.getByRole("button", { name: /BUILD —/i }));
    expect(store.getState().datacenters[0]!.lotId).toBe(lot.id);
  });

  it("lets the player pick a different lot in the select", () => {
    const state = newGame(42);
    const store = createGameStore(state);
    const regionId = state.map.regions[0]!.id as RegionId;
    const lots = availableRegionLots(state, regionId);
    render(
      <StoreProvider store={store}>
        <NewDatacenterModal onClose={() => {}} regionId={regionId} />
      </StoreProvider>,
    );
    fireEvent.change(screen.getByLabelText("LOT"), { target: { value: lots[2]!.id } });
    fireEvent.click(screen.getByRole("button", { name: /BUILD —/i }));
    expect(store.getState().datacenters[0]!.lotId).toBe(lots[2]!.id);
  });

  it("falls back to the default lot when the lotId prop is not a free lot", () => {
    const state = newGame(42);
    const regionId = state.map.regions[0]!.id as RegionId;
    const infra = state.map.regions[0]!.grid.lots.find((lot) => lot.kind !== "buildable")!;
    render(
      <StoreProvider store={createGameStore(state)}>
        <NewDatacenterModal onClose={() => {}} regionId={regionId} lotId={infra.id} />
      </StoreProvider>,
    );
    expect((screen.getByLabelText("LOT") as HTMLSelectElement).value).toBe(defaultLotForNewDatacenter(state, regionId)!.id);
  });

  it("shows 'Region full — no free lots' and disables BUILD when every lot is taken", () => {
    const base = newGame(42);
    const region = base.map.regions[0]!;
    const state = {
      ...base,
      map: {
        ...base.map,
        regions: base.map.regions.map((r) =>
          r.id === region.id
            ? { ...r, grid: { cols: 1, rows: 1, lots: [{ id: `${r.id}:0:0`, col: 0, row: 0, kind: "power_station" as const }] } }
            : r,
        ),
      },
    };
    render(<Wrapper state={state} regionId={region.id as RegionId} />);
    expect(screen.getByText("Region full — no free lots")).toBeTruthy();
    expect(screen.queryByLabelText("LOT")).toBeNull();
    expect(screen.getByRole("button", { name: /BUILD —/i })).toHaveProperty("disabled", true);
  });
});
