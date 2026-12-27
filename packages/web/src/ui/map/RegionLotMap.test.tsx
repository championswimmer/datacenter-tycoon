import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DATACENTER_CATALOG,
  newGame,
  reduce,
  regionGridRoads,
  regionLotCounts,
  regionLotViews,
} from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";
import { nextDcId } from "../../store/ids.js";
import { RegionLotMap } from "./RegionLotMap.js";
import { LOT_KIND_LABEL, lotLabel } from "./lotLabels.js";

function stateWithOneDc() {
  const initial = newGame(42, { startingCash: 4_000_000 });
  const dcId = nextDcId();
  const state: GameState = reduce(initial, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG.garage!.id,
    dcId,
    regionId: initial.map.regions[0]!.id,
  });
  return { state, dcId };
}

describe("RegionLotMap", () => {
  it("draws roads on every grid line, perimeter roads thicker", () => {
    const state = newGame(42);
    const region = state.map.regions[0]!;
    const { container } = render(<RegionLotMap region={region} datacenters={[]} />);
    const roads = regionGridRoads(region.grid);
    expect(container.querySelectorAll("[data-road]")).toHaveLength(roads.length);
    expect(container.querySelectorAll("[data-perimeter]")).toHaveLength(roads.filter((r) => r.perimeter).length);
    const perimeterWidth = Number(container.querySelector("[data-perimeter] line")!.getAttribute("stroke-width"));
    const innerWidth = Number(container.querySelector("[data-road]:not([data-perimeter]) line")!.getAttribute("stroke-width"));
    expect(perimeterWidth).toBeGreaterThan(innerWidth);
  });

  it("labels every infrastructure lot with its kind and shows the free-lot count", () => {
    const state = newGame(42);
    const region = state.map.regions[0]!;
    render(<RegionLotMap region={region} datacenters={[]} />);

    const infra = regionLotViews(state, region.id).filter((lot) => lot.kind !== "buildable");
    expect(infra.length).toBeGreaterThanOrEqual(3);
    for (const lot of infra) {
      expect(screen.getByRole("img", { name: `${LOT_KIND_LABEL[lot.kind]}, lot ${lotLabel(lot)}` })).toBeTruthy();
    }
    const counts = regionLotCounts(state, region.id);
    expect(screen.getByTestId("region-lot-counts").textContent).toBe(`${counts.free} / ${counts.buildable} lots free`);
    expect(screen.getByRole("list", { name: "Site plan legend" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "SITE PLAN" }).getAttribute("aria-describedby")).toBeTruthy();
  });

  it("shows occupied lots as the datacenter (click opens it) and free lots as build buttons", () => {
    const { state, dcId } = stateWithOneDc();
    const region = state.map.regions[0]!;
    const dc = state.datacenters[0]!;
    const onOpen = vi.fn();
    const onBuildLot = vi.fn();
    render(
      <RegionLotMap region={region} datacenters={state.datacenters} onBuildLot={onBuildLot} onOpenDatacenter={onOpen} />,
    );

    const occupied = screen.getByRole("button", { name: new RegExp(`^${dc.name} .*Open datacenter`) });
    expect(occupied.getAttribute("data-lot-state")).toBe("occupied");
    expect(occupied.getAttribute("data-lot-id")).toBe(dc.lotId);
    fireEvent.click(occupied);
    expect(onOpen).toHaveBeenCalledWith(dcId);

    const counts = regionLotCounts(state, region.id);
    expect(counts.occupied).toBe(1);
    const freeButtons = screen.getAllByRole("button", { name: /^Free lot .*select to build a datacenter on it$/ });
    expect(freeButtons).toHaveLength(counts.free);

    const target = freeButtons[3]!;
    fireEvent.click(target);
    expect(onBuildLot).toHaveBeenCalledWith(target.getAttribute("data-lot-id"));
    expect(target.getAttribute("tabindex")).toBe("0");
  });

  it("activates free lots from the keyboard", () => {
    const state = newGame(42);
    const region = state.map.regions[0]!;
    const onBuildLot = vi.fn();
    render(<RegionLotMap region={region} datacenters={[]} onBuildLot={onBuildLot} />);
    const first = screen.getAllByRole("button", { name: /select to build a datacenter on it$/ })[0]!;
    fireEvent.keyDown(first, { key: "Enter" });
    fireEvent.keyDown(first, { key: " " });
    expect(onBuildLot).toHaveBeenCalledTimes(2);
  });

  it("disables free lots (not focusable, no callback) when building is blocked", () => {
    const state = newGame(42);
    const region = state.map.regions[0]!;
    const onBuildLot = vi.fn();
    render(<RegionLotMap region={region} datacenters={[]} onBuildLot={onBuildLot} buildDisabled />);
    const lot = screen.getAllByRole("button", { name: /^Free lot/ })[0]!;
    expect(lot.getAttribute("aria-disabled")).toBe("true");
    expect(lot.getAttribute("tabindex")).toBeNull();
    fireEvent.click(lot);
    expect(onBuildLot).not.toHaveBeenCalled();
  });

  it("makes the power station, substations and network exchange open their upgrades, but not the cooling plant", () => {
    const state = newGame(42);
    const region = state.map.regions[0]!;
    const onOpenUtility = vi.fn();
    const { container } = render(<RegionLotMap region={region} datacenters={[]} onOpenUtility={onOpenUtility} />);

    for (const lot of region.grid.lots.filter((candidate) => candidate.kind !== "buildable")) {
      const tile = container.querySelector(`[data-lot-id="${lot.id}"]`)!;
      onOpenUtility.mockClear();
      fireEvent.click(tile);
      if (lot.kind === "cooling_plant") {
        expect(tile.getAttribute("role")).toBe("img");
        expect(onOpenUtility).not.toHaveBeenCalled();
      } else {
        expect(tile.getAttribute("role")).toBe("button");
        expect(onOpenUtility).toHaveBeenCalledWith(lot.kind === "network_switch" ? "network" : "power");
      }
    }
  });
});
