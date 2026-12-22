import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  newGame,
  reduce,
  DATACENTER_CATALOG,
  RACK_CATALOG,
} from "@datacenter-tycoon/game-logic";
import type { RackActivityView } from "@datacenter-tycoon/game-logic";
import type { RackMaintenanceView } from "../../store/selectors.js";
import { Grid, getGridColumnIndexes, getGridRowModels, getRackPlacementLookup } from "./Grid.js";
import { nextDcId, nextRackPlacementId } from "../../store/ids.js";

function buildState() {
  let state = newGame(42);
  const dcId = nextDcId();
  const firstRegionId = state.map.regions[0]!.id;
  state = reduce(state, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG["garage"]!.id, // 2 rows × 4 positions
    dcId,
    regionId: firstRegionId,
  });
  return { state, dcId };
}

function maintenanceMapFor(
  placements: Array<{ id: RackMaintenanceView["placementId"] }>,
): Map<RackMaintenanceView["placementId"], RackMaintenanceView> {
  return new Map(
    placements.map((placement) => [
      placement.id,
      {
        placementId: placement.id,
        ageMonths: 0,
        status: "healthy",
        repairProgressDays: 0,
        repairCompletionPercent: 0,
        repairEtaSubticks: 0,
        repairEtaDays: 0,
        repairEtaTicks: 0,
        failureProbability: 0,
      },
    ]),
  );
}

function activityMapFor(
  placements: Array<{ id: RackMaintenanceView["placementId"] }>,
): Map<RackMaintenanceView["placementId"], RackActivityView> {
  return new Map(
    placements.map((placement) => [
      placement.id,
      {
        placementId: placement.id,
        specId: RACK_CATALOG.C1!.id,
        kind: "compute",
        status: "idle",
        reservedPowerKw: RACK_CATALOG.C1!.powerDrawKw,
        billedPowerKw: 0.8,
      },
    ]),
  );
}

describe("Grid", () => {
  it("reuses memoized placement lookups and coordinate lists for unchanged inputs", () => {
    const { state, dcId } = buildState();
    const dc = state.datacenters.find((entry) => entry.id === dcId)!;

    expect(getRackPlacementLookup(dc.placements)).toBe(getRackPlacementLookup(dc.placements));
    expect(getGridRowModels(dc.spec.rows, dc.spec.positionsPerRow)).toBe(
      getGridRowModels(dc.spec.rows, dc.spec.positionsPerRow),
    );
    expect(getGridColumnIndexes(dc.spec.positionsPerRow)).toBe(getGridColumnIndexes(dc.spec.positionsPerRow));
  });

  it("renders correct number of empty slots for a garage DC (2×4=8)", () => {
    const { state, dcId } = buildState();
    const dc = state.datacenters.find(d => d.id === dcId)!;
    render(
      <Grid
        datacenter={dc}
        rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
        rackActivityByPlacementId={activityMapFor(dc.placements)}
        hasActiveContract={false}
        hasFault={false}
        onSlotClick={vi.fn()}
        onDecommission={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    // 2 rows × 4 positions = 8 empty slot buttons
    const slots = screen.getAllByRole("button");
    expect(slots).toHaveLength(8);
  });

  it("renders row labels A and B", () => {
    const { state, dcId } = buildState();
    const dc = state.datacenters.find(d => d.id === dcId)!;
    render(
      <Grid
        datacenter={dc}
        rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
        rackActivityByPlacementId={activityMapFor(dc.placements)}
        hasActiveContract={false}
        hasFault={false}
        onSlotClick={vi.fn()}
        onDecommission={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    expect(screen.getByText("A")).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
  });

  it("renders column labels 1–4", () => {
    const { state, dcId } = buildState();
    const dc = state.datacenters.find(d => d.id === dcId)!;
    render(
      <Grid
        datacenter={dc}
        rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
        rackActivityByPlacementId={activityMapFor(dc.placements)}
        hasActiveContract={false}
        hasFault={false}
        onSlotClick={vi.fn()}
        onDecommission={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
  });

  it("calls onSlotClick with correct row+position when empty slot is clicked", () => {
    const { state, dcId } = buildState();
    const dc = state.datacenters.find(d => d.id === dcId)!;
    const handler = vi.fn();
    render(
      <Grid
        datacenter={dc}
        rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
        rackActivityByPlacementId={activityMapFor(dc.placements)}
        hasActiveContract={false}
        hasFault={false}
        onSlotClick={handler}
        onDecommission={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    // Click first empty slot (row 0, position 0)
    fireEvent.click(screen.getAllByRole("button")[0]!);
    expect(handler).toHaveBeenCalledWith(0, 0);
  });

  it("renders a RackTile (no + button) for a filled slot", () => {
    const { state: s0, dcId } = buildState();
    const placementId = nextRackPlacementId();
    const state = reduce(s0, {
      type: "PlaceRack",
      dcId,
      specId: RACK_CATALOG["C1"]!.id,
      row: 0,
      position: 0,
      placementId,
    });
    const dc = state.datacenters.find(d => d.id === dcId)!;
    render(
      <Grid
        datacenter={dc}
        rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
        rackActivityByPlacementId={activityMapFor(dc.placements)}
        hasActiveContract={false}
        hasFault={false}
        onSlotClick={vi.fn()}
        onDecommission={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    // 1 filled slot → only 7 empty buttons (+ 1 decommission button inside the tile = 8 total)
    expect(screen.getAllByRole("button", { name: /^Empty slot/ })).toHaveLength(7);
  });

  describe("build mode", () => {
    function renderArmed(armed: boolean, onSlotClick = vi.fn()) {
      const { state, dcId } = buildState();
      const dc = state.datacenters.find(d => d.id === dcId)!;
      const view = render(
        <Grid
          datacenter={dc}
          armedSpec={armed ? RACK_CATALOG.M1 : undefined}
          rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
          rackActivityByPlacementId={activityMapFor(dc.placements)}
          hasActiveContract={false}
          hasFault={false}
          onSlotClick={onSlotClick}
          onDecommission={vi.fn()}
          onMove={vi.fn()}
        />,
      );
      return { view, onSlotClick, first: screen.getAllByRole("button")[0]! };
    }

    it("says what a click will do, and previews the armed rack in every empty slot", () => {
      const { view, first } = renderArmed(true);
      expect(first.getAttribute("aria-label")).toBe("Empty slot row A position 1 — place M1 Memory Rack");
      expect(first.getAttribute("data-kind")).toBe("memory");
      expect(first.hasAttribute("title")).toBe(false);
      expect(view.container.querySelectorAll('[data-ghost="M1"]')).toHaveLength(8);
    });

    it("has no ghost while nothing is armed", () => {
      const { view, first } = renderArmed(false);
      expect(first.getAttribute("aria-label")).toBe("Empty slot row A position 1 — pick a rack from the build bar");
      expect(view.container.querySelector("[data-ghost]")).toBeNull();
    });

    it("activates a slot once per key press (the native button click is the only handler)", async () => {
      const { onSlotClick, first } = renderArmed(true);
      const user = userEvent.setup();
      first.focus();
      await user.keyboard("{Enter}");
      expect(onSlotClick).toHaveBeenCalledTimes(1);
      await user.keyboard(" ");
      expect(onSlotClick).toHaveBeenCalledTimes(2);
    });

    it("cancels the repeats of a held Enter or Space, so one press buys one rack", () => {
      const { first } = renderArmed(true);
      // A cancelled keydown never becomes the native button click.
      for (const key of ["Enter", " "]) {
        expect(fireEvent.keyDown(first, { key })).toBe(true);
        expect(fireEvent.keyDown(first, { key, repeat: true })).toBe(false);
      }
      expect(fireEvent.keyDown(first, { key: "ArrowRight", repeat: true })).toBe(true);
    });
  });

  describe("liquid pipe layer", () => {
    function renderGrid(liquidCooled: boolean | undefined, withRack = false) {
      const { state: s0, dcId } = buildState();
      const state = withRack
        ? reduce(s0, {
            type: "PlaceRack",
            dcId,
            specId: RACK_CATALOG["C1"]!.id,
            row: 0,
            position: 1,
            placementId: nextRackPlacementId(),
          })
        : s0;
      const dc = state.datacenters.find(d => d.id === dcId)!;
      return render(
        <Grid
          datacenter={dc}
          rackMaintenanceByPlacementId={maintenanceMapFor(dc.placements)}
          rackActivityByPlacementId={activityMapFor(dc.placements)}
          hasActiveContract={false}
          hasFault={false}
          liquidCooled={liquidCooled}
          onSlotClick={vi.fn()}
          onDecommission={vi.fn()}
          onMove={vi.fn()}
        />,
      );
    }

    it("renders no pipes or legend unless liquid cooled", () => {
      for (const flag of [undefined, false]) {
        const { container, unmount } = renderGrid(flag);
        expect(container.querySelectorAll("[data-pipe-branch]")).toHaveLength(0);
        expect(container.querySelector("[data-liquid-loop-legend]")).toBeNull();
        unmount();
      }
    });

    it("renders one aria-hidden branch per slot (2×4=8) and a legend when liquid cooled", () => {
      const { container } = renderGrid(true);
      const branches = container.querySelectorAll("[data-pipe-branch]");
      expect(branches).toHaveLength(8);
      branches.forEach(b => expect(b.getAttribute("aria-hidden")).toBe("true"));
      const legend = container.querySelector("[data-liquid-loop-legend]");
      expect(legend?.getAttribute("aria-hidden")).toBe("true");
    });

    it("marks occupied slots as plumbed and empty slots as capped stubs", () => {
      const { container } = renderGrid(true, true);
      const states = Array.from(container.querySelectorAll("[data-pipe-branch]")).map(b => b.getAttribute("data-state"));
      expect(states.filter(s => s === "occupied")).toHaveLength(1);
      expect(states.filter(s => s === "empty")).toHaveLength(7);
    });

    it("does not change the interactive controls", () => {
      renderGrid(true);
      expect(screen.getAllByRole("button")).toHaveLength(8);
    });
  });
});
