import { newGame } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GameScreen } from "./GameScreen.js";

vi.mock("./scene/SceneCanvas.js", () => ({
  default: (props: { bench: boolean; showFps: boolean }) => (
    <div data-testid="scene-canvas" data-bench={String(props.bench)} />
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

describe("GameScreen", () => {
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
});
