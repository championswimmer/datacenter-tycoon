import { newGame } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GameScreen } from "./GameScreen.js";

vi.mock("./scene/SceneCanvas.js", () => ({
  default: (props: { bench: boolean; showFps: boolean; route: { scene: string }; projection: string }) => (
    <div
      data-testid="scene-canvas"
      data-bench={String(props.bench)}
      data-scene={props.route.scene}
      data-route={JSON.stringify(props.route)}
      data-projection={props.projection}
    />
  ),
}));

function renderGame() {
  const store = createGameStore(newGame(7, { playerName: "Acme Corp" }));
  return render(
    <StoreProvider store={store}>
      <GameScreen />
    </StoreProvider>,
  );
}

const routeOf = () => JSON.parse(screen.getByTestId("scene-canvas").getAttribute("data-route")!);

describe("GameScreen", () => {
  beforeEach(() => {
    window.location.hash = "";
    window.localStorage?.clear?.();
  });

  it("overlays the shared TopBar on the lazily loaded canvas", async () => {
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(screen.getByText("Acme Corp")).toBeTruthy();
    expect(screen.getByTestId("hud-panel-top")).toBeTruthy();
  });

  it("renders the HUD after the canvas so it stacks on top, with the TopBar inside a pointer-events panel", async () => {
    const { container } = renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    const screenEl = container.firstElementChild!;
    const children = Array.from(screenEl.children);
    const canvasIndex = children.findIndex((el) => el.querySelector('[data-testid="scene-canvas"]') || el.getAttribute("data-testid") === "scene-canvas");
    const hudIndex = children.findIndex((el) => el.getAttribute("data-testid") === "hud");
    expect(canvasIndex).toBeGreaterThanOrEqual(0);
    expect(hudIndex).toBeGreaterThan(canvasIndex);
    expect(screen.getByTestId("hud").contains(screen.getByTestId("hud-panel-top"))).toBe(true);
  });

  it("opens the world by default and normalises the URL to #/world without a history entry", async () => {
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(routeOf()).toEqual({ scene: "world" });
    expect(window.location.hash).toBe("#/world");
  });

  it("deep links open the right scene when the region exists", async () => {
    window.location.hash = "#/region/eu_west";
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(routeOf()).toEqual({ scene: "district", regionId: "eu_west" });
    expect(screen.getByTestId("scene-title").textContent).toBe("Dublin · EU West");
  });

  it("falls back to the world for unknown regions and datacenters", async () => {
    window.location.hash = "#/region/atlantis";
    const { unmount } = renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(routeOf()).toEqual({ scene: "world" });
    expect(window.location.hash).toBe("#/world");
    unmount();

    window.location.hash = "#/dc/not-a-dc";
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(routeOf()).toEqual({ scene: "world" });
  });

  it("follows hash changes (back/forward) between scenes", async () => {
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    act(() => {
      window.location.hash = "#/region/us_west";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(routeOf()).toEqual({ scene: "district", regionId: "us_west" });
    act(() => {
      window.location.hash = "#/world";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(routeOf()).toEqual({ scene: "world" });
  });

  it("the world map offers a projection toggle that reaches the canvas; the region view has none", async () => {
    window.location.hash = "#/world";
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(screen.getByTestId("scene-canvas").getAttribute("data-projection")).toBe("perspective");
    fireEvent.click(screen.getByRole("button", { name: "Perspective" }));
    expect(screen.getByTestId("scene-canvas").getAttribute("data-projection")).toBe("orthographic");
  });

  it("the HUD offers a way back to the world from the region view, without any projection toggle", async () => {
    window.location.hash = "#/region/us_east";
    renderGame();
    await waitFor(() => expect(screen.getByTestId("scene-canvas")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /perspective|orthographic/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "← World" }));
    expect(window.location.hash).toBe("#/world");
  });
});
