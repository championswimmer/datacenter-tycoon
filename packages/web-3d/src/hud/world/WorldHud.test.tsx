import { newGame, REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { selectMarketContractViews, selectRegions } from "@datacenter-tycoon/web/store/selectors";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getLookSettings, setLookSettingsForTests, LookSettingsStore } from "../../look/lookSettings.js";
import { getWorldUi, resetWorldUi, setWorldUi } from "../../scenes/world/worldUiStore.js";
import { WorldHud } from "./WorldHud.js";

function renderHud(seed = 7) {
  const store = createGameStore(newGame(seed, { playerName: "Acme Corp" }));
  const utils = render(
    <StoreProvider store={store}>
      <WorldHud />
    </StoreProvider>,
  );
  return { store, ...utils };
}

beforeEach(() => {
  window.location.hash = "#/world";
});
afterEach(() => {
  resetWorldUi();
});

describe("overlay switcher and legend (#126)", () => {
  it("shows each mode's legend with the same min/max values the RegionTable shows", () => {
    const { store } = renderHud();
    const regions = selectRegions(store.getState());
    const costs = regions.map((r) => r.powerCostPerKwh);
    fireEvent.click(screen.getByRole("button", { name: "Power $" }));
    expect(getWorldUi().overlay).toBe("powerCost");
    expect(screen.getByTestId("legend-good").textContent).toBe(`$${Math.min(...costs).toFixed(3)}`);
    expect(screen.getByTestId("legend-bad").textContent).toBe(`$${Math.max(...costs).toFixed(3)}`);

    fireEvent.click(screen.getByRole("button", { name: "Staff left" }));
    const left = regions.map((r) => r.totalStaffAvailable - r.staffUsed);
    expect(screen.getByTestId("legend-good").textContent).toBe(Math.max(...left).toLocaleString());
    expect(screen.getByTestId("legend-bad").textContent).toBe(Math.min(...left).toLocaleString());

    fireEvent.click(screen.getByRole("button", { name: "Staff left" })); // pressing the active mode turns it off
    expect(getWorldUi().overlay).toBe("none");
    expect(screen.queryByTestId("overlay-legend")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tax" }));
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(getWorldUi().overlay).toBe("none");
  });
});

describe("region metric bars toggle and legend (#180)", () => {
  const useStore = (regionBars?: boolean): LookSettingsStore => {
    const data = new Map<string, string>();
    if (regionBars !== undefined) data.set("dctycoon.web3d.look.v1", JSON.stringify({ regionBars }));
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const store = new LookSettingsStore(storage, { coarsePointer: false });
    setLookSettingsForTests(store);
    return store;
  };
  afterEach(() => setLookSettingsForTests(null));

  it("has a pressed 'Region metric bars' switch that flips the persisted setting and shows / hides the legend", () => {
    const store = useStore();
    renderHud();
    const toggle = screen.getByTestId("region-bars-toggle");
    expect(toggle.getAttribute("aria-label")).toBe("Region metric bars");
    expect(toggle.getAttribute("aria-pressed")).toBe("true"); // on by default on a desktop
    const legend = screen.getByTestId("bars-legend");
    expect(legend.textContent).toMatch(/Longer = higher/);
    expect(legend.textContent).toMatch(/green = better/);
    expect(legend.textContent).toMatch(/red = worse/);
    expect(screen.getByTestId("bars-legend-key").textContent).toBe("P$ power cost · W$ wages · Tx tax · Pw power left · St staff left");

    fireEvent.click(toggle);
    expect(store.get().regionBars).toBe(false);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("bars-legend")).toBeNull();
    fireEvent.click(toggle);
    expect(store.get().regionBars).toBe(true);
    expect(getLookSettings()).toBe(store);
    expect(screen.getByTestId("bars-legend")).toBeTruthy();
  });

  it("starts off when the stored preference says so, next to the overlay legend when one is active", () => {
    useStore(false);
    renderHud();
    expect(screen.getByTestId("region-bars-toggle").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("bars-legend")).toBeNull();
    fireEvent.click(screen.getByTestId("region-bars-toggle"));
    fireEvent.click(screen.getByRole("button", { name: "Tax" }));
    expect(screen.getByTestId("overlay-legend")).toBeTruthy();
    expect(screen.getByTestId("bars-legend")).toBeTruthy();
  });

  it("marks the switcher as a label occluder so region labels never slide under it", () => {
    useStore();
    renderHud();
    expect(screen.getByTestId("overlay-switcher").hasAttribute("data-hud-occluder")).toBe(true);
  });
});

describe("region selection and build flow (#127)", () => {
  it("opens the shared RegionPanel for the selected region and closes it", () => {
    renderHud();
    expect(screen.queryByTestId("region-panel-host")).toBeNull();
    act(() => setWorldUi({ selectedRegionId: "eu_west" }));
    const host = screen.getByTestId("region-panel-host");
    expect(within(host).getByText(/EU West/i)).toBeTruthy();
    fireEvent.click(within(host).getByRole("button", { name: /close/i }));
    expect(screen.queryByTestId("region-panel-host")).toBeNull();
    expect(getWorldUi().selectedRegionId).toBeNull();
  });

  it("enters the district of the region", () => {
    renderHud();
    act(() => setWorldUi({ selectedRegionId: "sa_east" }));
    fireEvent.click(screen.getByRole("button", { name: /Enter São Paulo district/ }));
    expect(window.location.hash).toBe("#/region/sa_east");
  });

  it("builds a datacenter entirely from the world map and lands in the region's district", async () => {
    const { store } = renderHud();
    act(() => setWorldUi({ selectedRegionId: "me_central" }));
    fireEvent.click(screen.getByRole("button", { name: /build here/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("ME Central")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^build —/i }));
    await waitFor(() => expect(store.getState().datacenters).toHaveLength(1));
    expect(store.getState().datacenters[0]!.regionId).toBe("me_central");
    await waitFor(() => expect(window.location.hash).toBe("#/region/me_central"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the player on the map when the build dialog is cancelled", async () => {
    renderHud();
    act(() => setWorldUi({ selectedRegionId: "us_west" }));
    fireEvent.click(screen.getByRole("button", { name: /build here/i }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.hash).toBe("#/world");
  });
});

describe("contract region hints (#128)", () => {
  it("highlights exactly the regions of the canonical affinity view and shows its copy", () => {
    const { store } = renderHud();
    const restricted = selectMarketContractViews(store.getState()).find((v) => v.affinity.restricted)!;
    expect(restricted).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Contract hints/ }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(restricted.contract.name) }));
    expect(getWorldUi().highlightedContractId).toBe(String(restricted.contract.id));
    expect(getWorldUi().highlightedRegionIds).toEqual(restricted.affinity.allowedRegionIds);
    expect(screen.getByTestId("contract-hint-banner").textContent).toContain(`Allowed regions: ${restricted.affinity.allowedRegions.join(", ")}`);

    fireEvent.click(screen.getByRole("button", { name: new RegExp(restricted.contract.name) }));
    expect(getWorldUi().highlightedRegionIds).toBeNull();
    expect(screen.queryByTestId("contract-hint-banner")).toBeNull();
  });

  it("gives unrestricted contracts no region hint", () => {
    const { store } = renderHud();
    const open = selectMarketContractViews(store.getState()).find((v) => !v.affinity.restricted)!;
    fireEvent.click(screen.getByRole("button", { name: /Contract hints/ }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(open.contract.name) }));
    expect(getWorldUi().highlightedRegionIds).toBeNull();
    expect(screen.getByTestId("contract-hint-banner").textContent).toContain("Any region");
  });

  it("shows the full contract name and tags each scope badge with its scope (the colour-coded pill)", () => {
    const { store } = renderHud();
    const views = selectMarketContractViews(store.getState());
    fireEvent.click(screen.getByRole("button", { name: /Contract hints/ }));
    const list = screen.getByRole("list", { name: "Contracts" });
    for (const v of views) {
      const button = within(list).getByRole("button", { name: new RegExp(v.contract.name) });
      expect(button.getAttribute("title")).toBe(v.contract.name);
      const badge = within(button).getByText(v.affinity.badgeLabel);
      expect(badge.getAttribute("data-scope")).toBe(v.affinity.key ?? "any");
    }
  });

  it("can be driven by any panel through setHighlightedContract", async () => {
    const { store } = renderHud();
    const restricted = selectMarketContractViews(store.getState()).find((v) => v.affinity.restricted)!;
    act(() => setWorldUi({ highlightedContractId: String(restricted.contract.id) }));
    await waitFor(() => expect(getWorldUi().highlightedRegionIds).toEqual(restricted.affinity.allowedRegionIds));
    act(() => setWorldUi({ highlightedContractId: "no-such-contract" }));
    await waitFor(() => expect(getWorldUi().highlightedContractId).toBeNull());
  });
});
