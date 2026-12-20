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
});
