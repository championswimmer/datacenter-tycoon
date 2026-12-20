import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ControlsHelp } from "./ControlsHelp.js";
import { DESKTOP_CONTROLS, TOUCH_CONTROLS } from "./controlsHelp.js";

describe("ControlsHelp", () => {
  it("lists every desktop and touch control once expanded", () => {
    render(<ControlsHelp />);
    expect(screen.queryByTestId("controls-help")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Controls" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    for (const entry of [...DESKTOP_CONTROLS, ...TOUCH_CONTROLS]) {
      expect(screen.getAllByText(entry.input).length).toBeGreaterThan(0);
    }
    expect(screen.getByText("Q / E")).toBeTruthy();
    expect(screen.getByText("Two-finger twist")).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByTestId("controls-help")).toBeNull();
  });

  it("is a disclosure rather than a modal, so camera keys keep working while it is open", () => {
    const { container } = render(<ControlsHelp />);
    fireEvent.click(screen.getByRole("button", { name: "Controls" }));
    expect(container.querySelector('[role="dialog"], [aria-modal="true"]')).toBeNull();
  });
});
