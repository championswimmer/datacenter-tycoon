import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { interactionStore } from "../interaction/interactionStore.js";
import { buildDatacenter, createTestGame } from "../testing/gameStates.js";
import { Hud } from "./Hud.js";

beforeEach(() => {
  window.location.hash = "";
  window.localStorage?.clear?.();
  interactionStore.reset();
});

describe("HUD build bar across halls", () => {
  it("starts clean in the next hall: what was said about one does not carry over", () => {
    const store = createGameStore(buildDatacenter(buildDatacenter(createTestGame(), "dc-a", "garage"), "dc-b", "garage"));
    const ui = (datacenterId: string) => (
      <StoreProvider store={store}>
        <Hud route={{ scene: "hall", datacenterId }} />
      </StoreProvider>
    );
    const view = render(ui("dc-a"));
    const bar = () => screen.getByTestId("rack-palette");
    const status = () => within(bar()).getByRole("status").textContent;
    fireEvent.click(bar().querySelector('[data-spec-id="C3"]')!);
    expect(status()).toContain("Tier 3 requires liquid cooling");

    view.rerender(ui("dc-b"));
    expect(status()).toContain("Pick a rack, then click slots");
  });
});
