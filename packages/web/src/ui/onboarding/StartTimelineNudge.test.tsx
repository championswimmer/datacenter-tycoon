import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StartTimelineNudge } from "./StartTimelineNudge.js";

describe("StartTimelineNudge", () => {
  it("keeps an empty polite live region mounted while inactive", () => {
    render(<StartTimelineNudge active={false} onStart={() => {}} onDismiss={() => {}} />);
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("announces the prompt and wires Start and dismiss", () => {
    const onStart = vi.fn();
    const onDismiss = vi.fn();
    render(<StartTimelineNudge active onStart={onStart} onDismiss={onDismiss} />);
    expect(screen.getByRole("status").textContent).toMatch(/first rack is live/i);

    fireEvent.click(screen.getByRole("button", { name: /start/i }));
    expect(onStart).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
