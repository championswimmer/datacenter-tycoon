import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.js";

vi.mock("./scene/SceneCanvas.js", () => ({
  default: () => <div data-testid="scene-canvas" />,
}));

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("App", () => {
  it("starts on the shared start screen before any session exists", () => {
    render(<App />);
    expect(screen.queryByTestId("hud")).toBeNull();
    expect(screen.getByRole("button", { name: /play|new game/i })).toBeTruthy();
  });

  it("links back to the 2D client from the start screen (#161)", () => {
    render(<App />);
    expect(screen.getByRole("link", { name: /2d version/i }).getAttribute("href")).toMatch(/^(\/|http:\/\/localhost:5173\/)$/);
  });
});
