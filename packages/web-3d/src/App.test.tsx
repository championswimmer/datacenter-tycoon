import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { resetPersistenceForTests } from "@datacenter-tycoon/web/store/persist";
import App from "./App.js";

vi.mock("./scene/SceneCanvas.js", () => ({
  default: () => <div data-testid="scene-canvas" />,
}));

beforeEach(async () => {
  await resetPersistenceForTests();
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("App", () => {
  it("starts on the shared start screen before any session exists", async () => {
    render(<App />);
    expect(screen.queryByTestId("hud")).toBeNull();
    // Saves are read from IndexedDB first (#50): a brief loading state, then Play.
    expect(await screen.findByRole("button", { name: /play|new game/i })).toBeTruthy();
  });

  it("links back to the 2D client from the start screen (#161)", () => {
    render(<App />);
    expect(screen.getByRole("link", { name: /2d version/i }).getAttribute("href")).toMatch(/^(\/|http:\/\/localhost:5173\/)$/);
  });
});
