import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DATACENTER_CATALOG,
  RACK_CATALOG,
  newGame,
  reduce,
} from "@datacenter-tycoon/game-logic";
import type { Contract, GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { nextDcId, nextRackPlacementId } from "../../store/ids.js";
import { ContractsPage } from "./ContractsPage.js";

function renderContractsPage(
  state: GameState = newGame(42, { playerName: "Acme Corp" }),
  currentDatacenterId?: string,
) {
  const store = createGameStore(state);
  render(
    <StoreProvider store={store}>
      <ContractsPage currentDatacenterId={currentDatacenterId} />
    </StoreProvider>,
  );
  return store;
}

describe("ContractsPage", () => {
  it("surfaces gold reliability guidance in the contracts header", () => {
    renderContractsPage();

    expect(screen.getByText("RELIABILITY OUTLOOK")).toBeTruthy();
    expect(screen.getByText("50 · GOLD")).toBeTruthy();
    expect(screen.getByText("— steady last tick")).toBeTruthy();
    expect(screen.getByText("Fulfilled contracts improve future opportunities; breaches reduce them.")).toBeTruthy();
    expect(screen.getByText("6 standard market offers")).toBeTruthy();
    expect(screen.getByText("Balanced mix of short and long-term work.")).toBeTruthy();
  });

  it("updates contracts guidance for platinum reliability states", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const trustedState: GameState = {
      ...base,
      player: {
        ...base.player,
        reliability: {
          score: 77,
          lastDelta: 3,
          recentOutcomes: [
            {
              contractId: "contract-good" as Contract["id"],
              contractName: "Trusted Anchor",
              tick: 1,
              kind: "fulfilled",
            },
          ],
        },
      },
    };

    renderContractsPage(trustedState);

    expect(screen.getByText("77 · PLATINUM")).toBeTruthy();
    expect(screen.getByText("▲ +3 last tick")).toBeTruthy();
    expect(screen.getByText("Reliable fulfillment unlocks more offers and a better long-term contract mix.")).toBeTruthy();
    expect(screen.getByText("8 market offers with Platinum-tier access")).toBeTruthy();
    expect(screen.getByText("Longer anchor contracts appear more often.")).toBeTruthy();
  });

  it("forwards current datacenter context to the market list", () => {
    let state = newGame(42, { playerName: "Acme Corp", startingCash: 4_000_000 });
    const dcId = nextDcId();
    state = reduce(state, {
      type: "BuildDatacenter",
      specId: DATACENTER_CATALOG.garage!.id,
      dcId,
      regionId: state.map.regions[0]!.id,
    });
    state = reduce(state, {
      type: "PlaceRack",
      dcId,
      specId: RACK_CATALOG.C1!.id,
      row: 0,
      position: 0,
      placementId: nextRackPlacementId(),
    });
    const contract: Contract = {
      id: "contract-page-context" as Contract["id"],
      name: "Page Context Compute",
      requirements: { vCpu: 8, ramGb: 0, storageTb: 0, gpuFlops: 0 },
      monthlyPayment: 12_000,
      penaltyPerMonth: 4_000,
      termMonths: 3,
      slaTargetPercent: 90,
      currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
      lifecycleState: "market_open",
      status: "offered",
      urgency: "standard",
      tier: 1,
      offeredAtTick: state.tick,
      expiresAtTick: (state.tick + 6) as Contract["expiresAtTick"],
    };
    state = {
      ...state,
      contractMarket: [contract],
      activeContracts: [],
    };

    const store = renderContractsPage(state, dcId);
    const acceptButton = screen.getAllByRole("button", { name: "ACCEPT CONTRACT" })
      .find((button) => !(button as HTMLButtonElement).disabled);
    expect(acceptButton).toBeTruthy();
    fireEvent.click(acceptButton!);

    expect(store.getState().activeContracts[0]?.assignedDcId).toBe(dcId);
    expect(screen.queryByText(/Click an eligible datacenter to accept this contract/i)).toBeNull();
  });
});
