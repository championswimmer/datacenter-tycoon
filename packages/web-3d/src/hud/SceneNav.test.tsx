import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createHallState, HALL_DC } from "../scenes/hall/hallTestFixture.js";
import { SceneNav, sceneTitle } from "./SceneNav.js";
import type { SceneRoute } from "../engine/types.js";

function renderNav(route: SceneRoute) {
  const state = createHallState({ racks: 1 });
  const store = createGameStore(state);
  render(
    <StoreProvider store={store}>
      <SceneNav route={route} projection="perspective" onProjectionChange={() => undefined} />
    </StoreProvider>,
  );
  return state;
}

describe("SceneNav titles", () => {
  it("names the hall after the datacenter's display name, not its id", () => {
    const state = renderNav({ scene: "hall", datacenterId: HALL_DC });
    const dc = state.datacenters.find((candidate) => String(candidate.id) === HALL_DC)!;
    expect(screen.getByTestId("scene-title").textContent).toBe(dc.name);
    expect(screen.getByTestId("scene-title").textContent).not.toContain(HALL_DC);
  });

  it("names a district after its region (city · name), like the 2D region panel", () => {
    const state = renderNav({ scene: "district", regionId: "eu_west" });
    const region = state.map.regions.find((candidate) => String(candidate.id) === "eu_west")!;
    expect(screen.getByTestId("scene-title").textContent).toBe(`${region.city} · ${region.name}`);
  });

  it("falls back to the id only for entities that do not exist", () => {
    expect(sceneTitle({ scene: "hall", datacenterId: "dc-x" })).toBe("Datacenter dc-x");
    expect(sceneTitle({ scene: "world" })).toBe("World");
  });
});
