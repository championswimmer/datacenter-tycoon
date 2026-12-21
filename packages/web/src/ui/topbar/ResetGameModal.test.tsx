import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const persistMocks = vi.hoisted(() => ({
  clearAllSaves: vi.fn<() => Promise<void>>(),
  suspendSaves: vi.fn<() => void>(),
}));
vi.mock("../../store/persist.js", () => persistMocks);

import { ResetGameModal } from "./ResetGameModal.js";

const reload = vi.fn();

beforeEach(() => {
  persistMocks.clearAllSaves.mockReset().mockResolvedValue(undefined);
  persistMocks.suspendSaves.mockReset();
  reload.mockReset();
  vi.stubGlobal("location", { ...window.location, origin: "http://x", pathname: "/", reload, href: "" });
  localStorage.setItem("datacenter-tycoon:tutorial-v1", "seen");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ResetGameModal", () => {
  it("stops autosaving, clears every save (awaited) and the tutorial flag, then reloads", async () => {
    const order: string[] = [];
    persistMocks.suspendSaves.mockImplementation(() => { order.push("suspend"); });
    persistMocks.clearAllSaves.mockImplementation(async () => { order.push("clear"); });
    render(<ResetGameModal onClose={() => undefined} />);

    fireEvent.click(screen.getByRole("button", { name: /reset|confirm|wipe|yes/i, hidden: false }));

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["suspend", "clear"]);
    expect(localStorage.getItem("datacenter-tycoon:tutorial-v1")).toBeNull();
  });

  it("closes on Escape without clearing anything", () => {
    const onClose = vi.fn();
    render(<ResetGameModal onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(persistMocks.clearAllSaves).not.toHaveBeenCalled();
  });
});
