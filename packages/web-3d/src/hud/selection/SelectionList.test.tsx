import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { interactionStore } from "../../interaction/interactionStore.js";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../../testing/gameStates.js";
import { PlacementPanel } from "../placement/PlacementPanel.js";
import { RackInspector } from "../inspector/RackInspector.js";
import { SelectionList } from "./SelectionList.js";

beforeEach(() => {
  interactionStore.reset();
  window.location.hash = "";
});
afterEach(() => interactionStore.reset());

function hall() {
  let state = buildDatacenter(createTestGame(), "dc-a", "warehouse");
  state = placeRack(state, dcId("dc-a"), "C0", "rack-1").state;
  const store = createGameStore(state);
  const ui = (
    <StoreProvider store={store}>
      <SelectionList route={{ scene: "hall", datacenterId: "dc-a" }} />
      <RackInspector onOpenPanel={() => undefined} />
      <PlacementPanel />
    </StoreProvider>
  );
  return { store, ...render(ui) };
}

describe("selection list — keyboard-only build loop in the hall (#160)", () => {
  it("is collapsed until opened, and exposes the slots as a listbox with a moving cursor", async () => {
    const user = userEvent.setup();
    hall();
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("l");
    const list = await screen.findByRole("listbox", { name: "Racks and slots" });
    expect(list.getAttribute("aria-activedescendant")).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(40);
    await vi.waitFor(() => expect(document.activeElement).toBe(list));

    // Arrow keys move the cursor and show the 3D hover frame for that slot.
    await user.keyboard("{ArrowRight}");
    expect(interactionStore.get().hover).toMatchObject({ kind: "slot", row: 0, position: 1 });
    await user.keyboard("{ArrowDown}");
    expect(interactionStore.get().hover).toMatchObject({ kind: "slot", row: 1, position: 1 });
    const active = screen.getAllByRole("option").find((option) => option.getAttribute("data-active") === "true")!;
    expect(active.id).toBe(list.getAttribute("aria-activedescendant"));
    expect(active.textContent).toMatch(/Row B, slot 2: empty/);
  });

  it("Enter on an empty slot opens the rack picker, Enter on a card places the rack, Enter on a rack opens the inspector", async () => {
    const user = userEvent.setup();
    const { store } = hall();
    await user.keyboard("l");
    const list = await screen.findByRole("listbox");
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
    await user.keyboard("{ArrowRight}{Enter}"); // Row A, slot 2
    expect(interactionStore.get().placement).toMatchObject({ datacenterId: "dc-a", row: 0, position: 1 });
    expect(await screen.findByText("INSTALL RACK")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Choosing a rack for Row A, slot 2/);

    // The dialog moves focus to its close button on the next frame; a keyboard user Tabs on from there.
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })));
    // The picker is a keyboard-operable dialog: Tab to a legal spec card and press Enter.
    const before = store.getState().datacenters[0]!.placements.length;
    const card = screen.getByText(RACK_CATALOG.C0!.name).closest("button")!;
    card.focus();
    await user.keyboard("{Enter}");
    expect(store.getState().datacenters[0]!.placements).toHaveLength(before + 1);
    expect(interactionStore.get().placement).toBeNull();

    // Focus returns to the list; the placed rack is now a rack item, and Enter selects it (inspector opens).
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("listbox")));
    await user.keyboard("{Home}{Enter}");
    expect(interactionStore.get().selection).toMatchObject({ kind: "rack", row: 0, position: 0 });
    expect(screen.getByTestId("rack-inspector")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Selected Row A, slot 1/);
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");

    // Escape steps back: selection first, then the list.
    await user.keyboard("{Escape}");
    expect(interactionStore.get().selection).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Selection list" }));
  });

  it("follows a selection made on the canvas", async () => {
    const user = userEvent.setup();
    hall();
    await user.click(screen.getByRole("button", { name: "Selection list" }));
    await screen.findByRole("listbox");
    const rack = hallRack();
    act(() => interactionStore.select(rack));
    const selected = screen.getAllByRole("option").filter((option) => option.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]!.textContent).toMatch(/Row A, slot 1/);
  });

  it("ignores the L shortcut while typing or while a dialog is open", async () => {
    const user = userEvent.setup();
    hall();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    await user.keyboard("l");
    expect(screen.queryByRole("listbox")).toBeNull();
    input.remove();
    act(() => interactionStore.openPlacement("dc-a", 0, 2));
    await screen.findByRole("dialog");
    await user.keyboard("l");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

function hallRack() {
  return { kind: "rack" as const, datacenterId: "dc-a", rackId: "rack-1", row: 0, position: 0 };
}

describe("selection list — district and world", () => {
  it("lists a district's datacenters and the build lot; Enter on a datacenter enters its hall", async () => {
    const user = userEvent.setup();
    let state = createTestGame();
    const regionId = state.map.regions[0]!.id;
    state = buildDatacenter(state, "dc-a", "garage", regionId);
    render(
      <StoreProvider store={createGameStore(state)}>
        <SelectionList route={{ scene: "district", regionId: String(regionId) }} />
      </StoreProvider>,
    );
    await user.keyboard("l");
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([expect.stringContaining("0/8 slots used"), "Build a datacenter here"]);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("listbox")));
    await user.keyboard("{Enter}");
    expect(window.location.hash).toBe("#/dc/dc-a");
  });

  it("world: Enter on a region opens its district, the same as a double-click / double-tap on the map", async () => {
    const user = userEvent.setup();
    const state = createTestGame();
    const regionId = String(state.map.regions[0]!.id);
    render(
      <StoreProvider store={createGameStore(state)}>
        <SelectionList route={{ scene: "world" }} />
      </StoreProvider>,
    );
    await user.keyboard("l");
    await screen.findAllByRole("option");
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("listbox")));
    await user.keyboard("{Home}{Enter}");
    expect(window.location.hash).toBe(`#/region/${regionId}`);
  });
});
