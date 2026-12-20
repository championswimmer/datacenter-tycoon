import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssetLoader, type AssetBackend } from "./assetLoader.js";
import { formatBytes } from "./formatBytes.js";
import { LoadingOverlay } from "./LoadingOverlay.js";
import { Group } from "three";

function controllableLoader() {
  let progress: (loaded: number, total: number) => void = () => undefined;
  let finish: () => void = () => undefined;
  const backend: AssetBackend = {
    fetchBytes: (_url, onProgress) => {
      progress = onProgress;
      return new Promise<ArrayBuffer>((resolve) => {
        finish = () => resolve(new ArrayBuffer(4));
      });
    },
    parse: async () => ({ scene: new Group() }),
  };
  const loader = new AssetLoader(backend);
  return { loader, progress: (l: number, t: number) => progress(l, t), finish: () => finish() };
}

describe("formatBytes", () => {
  it("formats B / KB / MB", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(300 * 1024)).toBe("300 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.00 MB");
    expect(formatBytes(-1)).toBe("0 B");
  });
});

describe("LoadingOverlay", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows bytes received once loading has taken longer than the delay, and hides when done", async () => {
    const { loader, progress, finish } = controllableLoader();
    render(<LoadingOverlay assets={loader} showAfterMs={250} />);
    expect(screen.queryByTestId("loading-overlay")).toBeNull();

    let pending!: Promise<unknown>;
    act(() => {
      pending = loader.load("/a.glb", "district");
    });
    act(() => progress(512 * 1024, 2 * 1024 * 1024));
    expect(screen.queryByTestId("loading-overlay")).toBeNull(); // quick loads never flash
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId("loading-overlay")).toBeTruthy();
    expect(screen.getByText("512 KB / 2.00 MB")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25");

    await act(async () => {
      finish();
      await pending;
    });
    expect(screen.queryByTestId("loading-overlay")).toBeNull();
  });

  it("shows an indeterminate bar when the total size is unknown", () => {
    const { loader, progress } = controllableLoader();
    render(<LoadingOverlay assets={loader} showAfterMs={0} />);
    act(() => {
      void loader.load("/a.glb", "hall");
    });
    act(() => progress(1024, 0));
    act(() => {
      vi.advanceTimersByTime(5);
    });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
    expect(screen.getByText("1.0 KB")).toBeTruthy();
  });
});
