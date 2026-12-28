import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { interactionStore } from "../../interaction/interactionStore.js";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../../testing/gameStates.js";
import { BuildPalette } from "../build-bar/BuildPalette.js";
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
      <BuildPalette datacenterId="dc-a" />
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

  const listStatus = () => screen.getByTestId("selection-status").textContent;
  const cursorText = () => screen.getAllByRole("option").find((option) => option.getAttribute("data-active") === "true")!.textContent;

  async function openList(user: ReturnType<typeof userEvent.setup>) {
    await user.keyboard("l");
    const list = await screen.findByRole("listbox");
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
    return list;
  }

  it("Enter places the armed rack and keeps focus and cursor, so one can move on and place again", async () => {
    const user = userEvent.setup();
    const { store } = hall();
    const list = await openList(user);
    act(() => interactionStore.arm("dc-a", "C0" as never));
    expect(screen.getByText("Arrow keys move, Enter places C0, Esc stops building.")).toBeTruthy();

    await user.keyboard("{ArrowRight}{Enter}"); // Row A, slot 2
    expect(store.getState().datacenters[0]!.placements).toHaveLength(2);
    expect(document.activeElement).toBe(list);
    expect(cursorText()).toMatch(/Row A, slot 2: .*\(compute\)/);
    // The 3D cursor frame moved from the now-filled slot to the rack standing there.
    expect(interactionStore.get().hover).toMatchObject({ kind: "rack", row: 0, position: 1 });
    expect(listStatus()).toBe("Placed C0 at Row A, slot 2.");

    await user.keyboard("{ArrowRight}{Enter}");
    expect(store.getState().datacenters[0]!.placements.map((p) => p.position)).toEqual([0, 1, 2]);
    expect(listStatus()).toBe("Placed C0 at Row A, slot 3.");
    expect(interactionStore.get().build).not.toBeNull();

    // Enter on the rack just placed: the slot is taken, no inspector.
    await user.keyboard("{Enter}");
    expect(interactionStore.get().selection).toBeNull();
    expect(screen.getByTestId("rack-palette").textContent).toContain("Slot is already occupied");
    expect(store.getState().datacenters[0]!.placements).toHaveLength(3);
  });

  it("still announces the rack that used up the cash and so stopped building", async () => {
    const user = userEvent.setup();
    const { store } = hall();
    const list = await openList(user);
    act(() => {
      // Exactly one more C0 is affordable.
      store.getState().player.cash = RACK_CATALOG.C0!.capexCost;
      interactionStore.arm("dc-a", "C0" as never);
    });
    await user.keyboard("{ArrowRight}{Enter}");
    expect(store.getState().datacenters[0]!.placements).toHaveLength(2);
    expect(interactionStore.get().build).toBeNull();
    expect(listStatus()).toBe("Placed C0 at Row A, slot 2.");
    expect(document.activeElement).toBe(list);
  });

  it("a held Enter acts once: its key repeats neither place nor toggle the inspector", async () => {
    const user = userEvent.setup();
    const { store } = hall();
    const list = await openList(user);
    act(() => interactionStore.arm("dc-a", "C0" as never));
    await user.keyboard("{ArrowRight}");
    fireEvent.keyDown(list, { key: "Enter", repeat: true });
    expect(store.getState().datacenters[0]!.placements).toHaveLength(1);
    fireEvent.keyDown(list, { key: "Enter" });
    fireEvent.keyDown(list, { key: "Enter", repeat: true });
    expect(store.getState().datacenters[0]!.placements).toHaveLength(2);
    expect(screen.getByTestId("rack-palette").textContent).not.toContain("Slot is already occupied");
  });

  it("Enter on an empty slot with nothing armed asks for a rack; Enter on a rack opens the inspector", async () => {
    const user = userEvent.setup();
    const { store } = hall();
    await openList(user);
    await user.keyboard("{ArrowRight}{Enter}");
    expect(store.getState().datacenters[0]!.placements).toHaveLength(1);
    expect(screen.getByTestId("rack-palette").textContent).toContain("Pick a rack from the build bar first");

    await user.keyboard("{Home}{Enter}");
    expect(interactionStore.get().selection).toMatchObject({ kind: "rack", row: 0, position: 0 });
    expect(screen.getByTestId("rack-inspector")).toBeTruthy();
    expect(listStatus()).toMatch(/Selected Row A, slot 1/);
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");
  });

  it("Escape steps back: stop building, then the selection, then the list", async () => {
    const user = userEvent.setup();
    hall();
    await openList(user);
    act(() => interactionStore.arm("dc-a", "C0" as never));
    await user.keyboard("{Escape}");
    expect(interactionStore.get().build).toBeNull();
    expect(screen.getByRole("listbox")).toBeTruthy();

    act(() => interactionStore.select(hallRack()));
    await user.keyboard("{Escape}");
    expect(interactionStore.get().selection).toBeNull();
    expect(screen.getByRole("listbox")).toBeTruthy();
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
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);
    await user.keyboard("l");
    expect(screen.queryByRole("listbox")).toBeNull();
    modal.remove();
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
    expect(options.map((option) => option.textContent).slice(0, 2)).toEqual([expect.stringContaining("0/8 slots used"), "Build a datacenter here"]);
    expect(options.slice(2).map((option) => option.textContent)).toEqual(expect.arrayContaining(["Network exchangenetwork upgrades", "Power stationpower upgrades"]));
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
