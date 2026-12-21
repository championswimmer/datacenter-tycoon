import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DATACENTER_CATALOG, newGame } from "@datacenter-tycoon/game-logic";
import type { Contract, GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { CompletedList } from "./CompletedList.js";

function buildHistoricalState(): GameState {
  const state = newGame(42, { playerName: "Acme Corp" });
  const assignedDcId = (state.datacenters[0]?.id ?? "dc-history") as NonNullable<Contract["assignedDcId"]>;
  const assignedRegionId = state.map.regions.find((region) => region.id.toString().startsWith("eu_"))?.id
    ?? state.map.regions[0]!.id;
  const allowedRegionIds = state.map.regions
    .filter((region) => region.id.toString().startsWith("eu_"))
    .map((region) => region.id);

  const historicalContract: Contract = {
    id: "contract-history-1" as Contract["id"],
    name: "EU Archive Vault",
    requirements: { vCpu: 0, ramGb: 64, storageTb: 10, gpuFlops: 0 },
    monthlyPayment: 8000,
    penaltyPerMonth: 3000,
    termMonths: 12,
    slaTargetPercent: 90,
    currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
    lifecycleState: "completed",
    status: "expired",
    urgency: "standard",
    tier: 1,
    regionAffinity: {
      key: "eu",
      allowedRegionIds,
    },
    offeredAtTick: 0,
    expiresAtTick: 12,
    startedAtTick: 0,
    assignedDcId,
  };

  return {
    ...state,
    datacenters: [{
      id: assignedDcId,
      name: "Frankfurt DC",
      spec: DATACENTER_CATALOG.garage!,
      placements: [],
      builtAtTick: 0,
      regionId: assignedRegionId,
      lotId: `${assignedRegionId}:0:0`,
      maintenanceStaff: 0,
    }],
    contracts: [historicalContract],
    contractMarket: [],
    activeContracts: [],
  };
}

function renderCompleted(state = buildHistoricalState()) {
  const store = createGameStore(state);
  render(
    <StoreProvider store={store}>
      <CompletedList />
    </StoreProvider>,
  );
  return store;
}

describe("CompletedList", () => {
  it("renders affinity badges and allowed-region copy for historical contracts", () => {
    renderCompleted();

    expect(screen.getByText("EU ONLY")).toBeTruthy();
    expect(screen.getByText(/Allowed regions:/i)).toBeTruthy();
    expect(screen.getByText(/DUB · Dublin · EU West/i)).toBeTruthy();
  });

  it("renders single-pass history counts in the aggregate footer", () => {
    const state = buildHistoricalState();
    state.contracts = [
      state.contracts[0]!,
      {
        ...state.contracts[0]!,
        id: "contract-history-2" as Contract["id"],
        lifecycleState: "cancelled",
        status: "cancelled",
      },
    ];

    renderCompleted(state);

    const footer = screen.getByText((_content, element) => Boolean(
      element?.textContent?.includes("Completed: 1")
      && element.textContent.includes("Cancelled: 1")
      && element.textContent.includes("History: 2")
      && element.className.includes("aggregateFooter")
    ));

    expect(footer).toBeTruthy();
    expect(screen.queryByText(/Expired offers:/i)).toBeNull();
  });

  it("hides expired unaccepted offers while keeping the empty history state", () => {
    const state = buildHistoricalState();
    const {
      assignedDcId: _assignedDcId,
      acceptedAtTick: _acceptedAtTick,
      startedAtTick: _startedAtTick,
      ...unacceptedOffer
    } = state.contracts[0]!;
    state.contracts = [{
      ...unacceptedOffer,
      id: "contract-expired-offer" as Contract["id"],
      lifecycleState: "market_expired",
      status: "expired",
      closedAtTick: 3,
    }];

    renderCompleted(state);

    expect(screen.getByText("No historical contracts yet.")).toBeTruthy();
    expect(screen.queryByText("OFFER EXPIRED")).toBeNull();
    expect(screen.queryByText("No penalty")).toBeNull();
  });
});
