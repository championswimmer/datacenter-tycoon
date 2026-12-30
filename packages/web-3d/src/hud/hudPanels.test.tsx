import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { summarizeOpenMarketContractFits, type GameState } from "@datacenter-tycoon/game-logic";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { isModalDialogOpen } from "../engine/inputBlock.js";
import { parseRoute } from "@datacenter-tycoon/web/router/hashRouter";
import { createHallState, HALL_DC } from "../scenes/hall/hallTestFixture.js";
import { Hud, type HudProps } from "./Hud.js";
import { actionForRoute, panelForHash } from "./hudPanels.js";
import { TUTORIAL_3D_STEPS } from "./tutorial3d.js";
import { parseSceneRoute } from "../engine/routes.js";

beforeEach(() => {
  window.location.hash = "";
  window.localStorage?.clear?.();
});

function renderHud(
  route: HudProps["route"] = { scene: "hall", datacenterId: HALL_DC },
  state: GameState = createHallState({ racks: 6 }),
) {
  const store = createGameStore(state);
  const view = render(
    <StoreProvider store={store}>
      <Hud route={route} projection="perspective" onProjectionChange={() => undefined} />
    </StoreProvider>,
  );
  return { store, ...view };
}

describe("hash → panel mapping (#144)", () => {
  it("maps the shared 2D routes to HUD actions", () => {
    expect(panelForHash("#/contracts")).toEqual({ type: "open", panel: { kind: "contracts" } });
    expect(panelForHash("#/contracts/dc-1")).toEqual({
      type: "open",
      panel: { kind: "contracts", currentDatacenterId: "dc-1" },
    });
    expect(panelForHash("#/finances")).toEqual({ type: "open", panel: { kind: "finances" } });
    expect(panelForHash("#/log")).toEqual({ type: "open", panel: { kind: "log" } });
    expect(panelForHash("#/map")).toEqual({ type: "scene", route: { scene: "world" } });
    expect(panelForHash("#/dc/dc-1/power")).toEqual({ type: "open", panel: { kind: "dc", dcId: "dc-1", tab: "power" } });
    expect(panelForHash("#/dc/dc-1/floor")).toEqual({ type: "close-dc" });
    expect(panelForHash("#/world")).toEqual({ type: "none" });
    expect(actionForRoute(parseRoute("#/region/x"))).toEqual({ type: "none" });
  });

  it("the scene route ignores panel hashes but not scene ones", () => {
    expect(parseSceneRoute("#/dc/dc-1/power")).toEqual({ scene: "hall", datacenterId: "dc-1" });
  });
});

describe("HUD management panels (#144)", () => {
  it("has an entry point for every 2D shell destination, each opening the shared page in a dialog", () => {
    renderHud();
    const open = (testId: string) => fireEvent.click(screen.getByTestId(testId));
    open("hud-open-contracts");
    expect(screen.getByTestId("hud-panel-contracts")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Contracts" }).getAttribute("aria-modal")).toBe("true");
    expect(isModalDialogOpen()).toBe(true); // the engine now ignores canvas input
    fireEvent.keyDown(window, { key: "Escape" });
    expect(isModalDialogOpen()).toBe(false);

    open("hud-open-finances");
    expect(screen.getByTestId("hud-panel-finances")).toBeTruthy();
    open("hud-open-finances"); // toggles
    expect(screen.queryByTestId("hud-panel-finances")).toBeNull();

    open("hud-open-log");
    expect(screen.getByTestId("hud-panel-log")).toBeTruthy();
    open("hud-open-datacenters");
    expect(screen.getByTestId("hud-panel-datacenters")).toBeTruthy();
    expect(screen.queryByTestId("hud-panel-log")).toBeNull(); // one panel at a time

    open("hud-open-resources");
    expect(screen.getByTestId("hud-panel-dc")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "RESOURCES" })).toBeTruthy();
  });

  it("offers Resources only inside a hall", () => {
    renderHud({ scene: "world" });
    expect(screen.queryByTestId("hud-open-resources")).toBeNull();
    expect(screen.getByTestId("hud-open-contracts")).toBeTruthy();
  });

  it("accepts a fitting market contract into the active hall in one click without a datacenter selector", () => {
    const hallState = createHallState({ racks: 6 });
    const fittingContract = summarizeOpenMarketContractFits(hallState).find(
      (summary) => summary.fitStatus === "fits" && summary.fittingDcIds.includes(HALL_DC),
    );
    expect(fittingContract).toBeDefined();

    const state = {
      ...hallState,
      contracts: hallState.contracts.filter((contract) => contract.id === fittingContract!.contractId),
      contractMarket: hallState.contractMarket.filter((contract) => contract.id === fittingContract!.contractId),
      activeContracts: [],
    };
    const { store } = renderHud({ scene: "hall", datacenterId: HALL_DC }, state);

    fireEvent.click(screen.getByTestId("hud-open-contracts"));
    fireEvent.click(screen.getByRole("button", { name: "ACCEPT CONTRACT" }));

    expect(screen.queryByText("Click an eligible datacenter to accept this contract:")).toBeNull();
    expect(store.getState().activeContracts.find((contract) => contract.id === fittingContract!.contractId)?.assignedDcId).toBe(
      HALL_DC,
    );
  });

  it("preserves a contextual 2D contracts handoff from world through one-click acceptance and hall normalization", async () => {
    const hallState = createHallState({ racks: 6 });
    const fittingContract = summarizeOpenMarketContractFits(hallState).find(
      (summary) => summary.fitStatus === "fits" && summary.fittingDcIds.includes(HALL_DC),
    );
    expect(fittingContract).toBeDefined();
    const state = {
      ...hallState,
      contracts: hallState.contracts.filter((contract) => contract.id === fittingContract!.contractId),
      contractMarket: hallState.contractMarket.filter((contract) => contract.id === fittingContract!.contractId),
      activeContracts: [],
    };
    const { store } = renderHud({ scene: "world" }, state);

    act(() => {
      window.location.hash = `/contracts/${HALL_DC}`;
    });

    await waitFor(() => {
      expect(screen.getByTestId("hud-panel-contracts")).toBeTruthy();
      expect(window.location.hash).toBe(`#/dc/${HALL_DC}`);
    });
    fireEvent.click(screen.getByRole("button", { name: "ACCEPT CONTRACT" }));

    expect(screen.queryByText("Click an eligible datacenter to accept this contract:")).toBeNull();
    expect(store.getState().activeContracts.find((contract) => contract.id === fittingContract!.contractId)?.assignedDcId).toBe(
      HALL_DC,
    );
  });

  it("a shared component navigating to #/contracts opens the panel and the URL returns to the scene route", async () => {
    renderHud();
    act(() => {
      window.location.hash = "/contracts";
    });
    await waitFor(() => expect(screen.getByTestId("hud-panel-contracts")).toBeTruthy());
    expect(window.location.hash).toBe(`#/dc/${HALL_DC}`);
  });

  it("a deep link from the world straight to #/dc/<id> is kept (the hash is not rewritten back to #/world)", async () => {
    renderHud({ scene: "world" });
    act(() => {
      window.location.hash = `/dc/${HALL_DC}`;
    });
    await waitFor(() => expect(window.location.hash).toBe(`#/dc/${HALL_DC}`));
    // Still there after the effect's own follow-up passes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.location.hash).toBe(`#/dc/${HALL_DC}`);
    expect(parseSceneRoute(window.location.hash)).toEqual({ scene: "hall", datacenterId: HALL_DC });
  });

  it("a 2D-style #/dc/<id>/power deep link from the world opens the hall, not the world", async () => {
    renderHud({ scene: "world" });
    act(() => {
      window.location.hash = `/dc/${HALL_DC}/power`;
    });
    await waitFor(() => expect(window.location.hash).toBe(`#/dc/${HALL_DC}`));
  });

  it("the datacenter page's FLOOR tab returns to the 3D hall", async () => {
    renderHud();
    fireEvent.click(screen.getByTestId("hud-open-resources"));
    fireEvent.click(screen.getByRole("tab", { name: "FLOOR" }));
    await waitFor(() => expect(screen.queryByTestId("hud-panel-dc")).toBeNull());
  });

  it("Credits are reachable from the settings panel and open in a HUD dialog", () => {
    renderHud();
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    fireEvent.click(screen.getByTestId("open-credits"));
    expect(screen.getByRole("dialog", { name: "Credits" })).toBeTruthy();
    expect(screen.getByTestId("credits-panel")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("hud-panel-credits")).toBeNull();
  });

  it("panels never block the whole HUD: the container ignores pointer events and each panel opts in", () => {
    renderHud();
    expect(screen.getByTestId("hud").className).toMatch(/hud/);
    expect(screen.getByTestId("hud-panel-menu").className).toMatch(/panel/);
  });

  it("the scene nav and the management menu share one flow column, so one can never sit behind the other", () => {
    renderHud();
    const column = screen.getByTestId("hud-left-column");
    expect(column.contains(screen.getByTestId("hud-panel-nav"))).toBe(true);
    expect(column.contains(screen.getByTestId("hud-panel-menu"))).toBe(true);
    const children = [...column.children].map((el) => el.getAttribute("data-testid"));
    expect(children).toEqual(["hud-panel-nav", "hud-panel-menu"]);
  });
});

describe("3D tutorial (#147)", () => {
  it("is passed to the shared TutorialModal from the ? button and covers camera, world, district, hall and the first contract", () => {
    renderHud();
    fireEvent.click(screen.getByRole("button", { name: "How to Play" }));
    expect(screen.getByRole("dialog").getAttribute("aria-labelledby")).toBe("tutorial-title");
    expect(screen.getByText("Moving around")).toBeTruthy();
    expect(screen.getByText(/Right \/ middle mouse drag/)).toBeTruthy();
    const ids = TUTORIAL_3D_STEPS.map((step) => step.id);
    expect(ids.slice(0, 5)).toEqual(["camera", "world", "district", "hall", "first-contract"]);
    expect(screen.getByText(`1 / ${TUTORIAL_3D_STEPS.length}`)).toBeTruthy();
    for (let i = 1; i < TUTORIAL_3D_STEPS.length; i++) fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Upkeep and growth")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens by itself on a fresh game the player has not seen it for", () => {
    const store = createGameStore(createHallState({ racks: 2 }));
    render(
      <StoreProvider store={store}>
        <Hud autoOpenTutorial />
      </StoreProvider>,
    );
    expect(screen.getByText("Moving around")).toBeTruthy();
  });

  it("pauses the sim while it is open and restores the speed on close (also when opened from the ? button)", () => {
    const { store } = renderHud();
    act(() => store.dispatch({ type: "SetSpeed", speed: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "How to Play" }));
    expect(store.getState().game.speed).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /skip tutorial/i }));
    expect(store.getState().game.speed).toBe(3);
  });

  it("starts a fresh game paused behind the auto-opened tutorial", () => {
    const store = createGameStore(createHallState({ racks: 2 }));
    act(() => store.dispatch({ type: "SetSpeed", speed: 1 }));
    render(
      <StoreProvider store={store}>
        <Hud autoOpenTutorial />
      </StoreProvider>,
    );
    expect(store.getState().game.speed).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /skip tutorial/i }));
    expect(store.getState().game.speed).toBe(1);
  });
});
