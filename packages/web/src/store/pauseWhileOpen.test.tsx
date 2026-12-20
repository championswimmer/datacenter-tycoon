import { describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { newGame } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "./gameStore.js";
import { StoreProvider } from "./storeContext.js";
import { usePauseWhileOpen } from "./pauseWhileOpen.js";

function Probe({ open }: { open: boolean }) {
  usePauseWhileOpen(open);
  return null;
}

function setup(speed: number, open: boolean) {
  const store = createGameStore(newGame(7, { playerName: "P" }));
  store.dispatch({ type: "SetSpeed", speed });
  const ui = (isOpen: boolean) => (
    <StoreProvider store={store}>
      <Probe open={isOpen} />
    </StoreProvider>
  );
  const view = render(ui(open));
  return { store, view, ui };
}

describe("usePauseWhileOpen", () => {
  it("pauses on open and restores the previous speed on close", () => {
    const { store, view, ui } = setup(2, true);
    expect(store.getState().game.speed).toBe(0);
    expect(store.getState().game.paused).toBe(true);
    view.rerender(ui(false));
    expect(store.getState().game.speed).toBe(2);
    expect(store.getState().game.paused).toBe(false);
  });

  it("pauses when it opens later, and restores when unmounted", () => {
    const { store, view, ui } = setup(3, false);
    expect(store.getState().game.speed).toBe(3);
    view.rerender(ui(true));
    expect(store.getState().game.speed).toBe(0);
    view.unmount();
    expect(store.getState().game.speed).toBe(3);
  });

  it("leaves an already paused game paused", () => {
    const { store, view, ui } = setup(0, true);
    view.rerender(ui(false));
    expect(store.getState().game.speed).toBe(0);
  });

  it("keeps a speed chosen while it was open", () => {
    const { store, view, ui } = setup(1, true);
    act(() => store.dispatch({ type: "SetSpeed", speed: 3 }));
    view.rerender(ui(false));
    expect(store.getState().game.speed).toBe(3);
  });
});
