import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LookSettingsStore, setLookSettingsForTests, type LookSettings } from "../../look/lookSettings.js";
import { SettingsMenu, SettingsPanel } from "./SettingsMenu.js";

const settings: LookSettings = { quality: "auto", autoTier: "medium", dayNight: true, regionBars: true };

describe("SettingsPanel", () => {
  const noop = () => undefined;

  it("offers auto / low / medium / high and says which tier auto is on", () => {
    render(<SettingsPanel settings={settings} projection="perspective" reducedMotion={false} onQuality={noop} onDayNight={noop} onProjection={noop} />);
    for (const name of ["Auto", "Low", "Medium", "High"]) expect(screen.getByRole("radio", { name })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Auto" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("quality-hint").textContent).toContain("Auto is on Medium");
  });

  it("reports quality, projection and day/night changes", () => {
    const onQuality = vi.fn();
    const onDayNight = vi.fn();
    const onProjection = vi.fn();
    render(
      <SettingsPanel settings={settings} projection="perspective" reducedMotion={false} onQuality={onQuality} onDayNight={onDayNight} onProjection={onProjection} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Low" }));
    expect(onQuality).toHaveBeenCalledWith("low");
    fireEvent.click(screen.getByRole("radio", { name: "Orthographic" }));
    expect(onProjection).toHaveBeenCalledWith("orthographic");
    fireEvent.click(screen.getByRole("checkbox", { name: /day and night cycle/i }));
    expect(onDayNight).toHaveBeenCalledWith(false);
  });

  it("hides the camera projection choice when it is locked (datacenter hall)", () => {
    render(<SettingsPanel settings={settings} projection="perspective" reducedMotion={false} onQuality={noop} onDayNight={noop} onProjection={noop} projectionLocked />);
    expect(screen.queryByRole("radio", { name: "Perspective" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Orthographic" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Auto" })).toBeTruthy();
  });

  it("explains reduced motion, and no longer claims AO is skipped in orthographic mode", () => {
    render(<SettingsPanel settings={settings} projection="orthographic" reducedMotion onQuality={noop} onDayNight={noop} onProjection={noop} />);
    expect(screen.getByText(/reduced motion/i)).toBeTruthy();
    expect(screen.queryByText(/ambient occlusion is skipped/i)).toBeNull();
  });
});

describe("SettingsMenu", () => {
  let store: LookSettingsStore;
  beforeEach(() => {
    store = new LookSettingsStore(undefined, { coarsePointer: false });
    setLookSettingsForTests(store);
  });
  afterEach(() => setLookSettingsForTests(null));

  it("is a disclosure behind a gear button, closed by Escape, and is not a modal (camera keys keep working)", () => {
    const { container } = render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} />);
    const gear = screen.getByRole("button", { name: "Display settings" });
    expect(gear.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("settings-panel")).toBeNull();
    fireEvent.click(gear);
    expect(screen.getByTestId("settings-panel")).toBeTruthy();
    expect(container.querySelector('[role="dialog"], [aria-modal="true"]')).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("settings-panel")).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  it("writes the quality tier and the day/night switch to the persisted store", () => {
    render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    fireEvent.click(screen.getByRole("radio", { name: "High" }));
    expect(store.get().quality).toBe("high");
    fireEvent.click(screen.getByRole("checkbox", { name: /day and night cycle/i }));
    expect(store.get().dayNight).toBe(false);
  });

  it("forwards projection changes", () => {
    const onProjectionChange = vi.fn();
    render(<SettingsMenu projection="perspective" onProjectionChange={onProjectionChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    fireEvent.click(screen.getByRole("radio", { name: "Orthographic" }));
    expect(onProjectionChange).toHaveBeenCalledWith("orthographic");
  });
});

describe("2D view link (#161)", () => {
  it("is in the settings panel and points at the 2D client", () => {
    render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    const link = screen.getByTestId("view-2d-link");
    expect(link.getAttribute("href")).toMatch(/^(\/|http:\/\/localhost:5173\/)$/);
  });

  it("has a clear 'Switch to 2D' link at the TOP of the panel (a short viewport scrolls the bottom out of sight) and a Credits button", () => {
    const onOpenCredits = vi.fn();
    render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} onOpenCredits={onOpenCredits} />);
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    const panel = screen.getByTestId("settings-panel");
    const link = screen.getByTestId("view-2d-link");
    expect(link.textContent).toMatch(/Switch to 2D/);
    // Before the first form control.
    const firstControl = panel.querySelector("input, fieldset");
    expect(link.compareDocumentPosition(firstControl as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByTestId("open-credits"));
    expect(onOpenCredits).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("settings-panel")).toBeNull(); // the panel gets out of the way
  });

  it("keeps a small '2D' link next to the gear while the panel is closed", () => {
    render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} />);
    expect(screen.queryByTestId("settings-panel")).toBeNull();
    const chip = screen.getByTestId("hud-view-2d-link");
    expect(chip.getAttribute("aria-label")).toBe("Switch to 2D");
    expect(chip.getAttribute("href")).toMatch(/^(\/|http:\/\/localhost:5173\/)$/);
  });

  it("uses the session handoff callback for both in-game 2D controls", () => {
    const onSwitchTo2d = vi.fn();
    render(<SettingsMenu projection="perspective" onProjectionChange={() => undefined} onSwitchTo2d={onSwitchTo2d} />);
    fireEvent.click(screen.getByTestId("hud-view-2d-link"));
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    fireEvent.click(screen.getByTestId("view-2d-link"));
    expect(onSwitchTo2d).toHaveBeenCalledTimes(2);
  });
});
