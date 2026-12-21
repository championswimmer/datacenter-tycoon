import { act, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyWithPreload, PanelFallback, scheduleIdlePrefetch } from "./lazy.js";

function Hello({ name }: { name: string }) {
  return <p>hello {name}</p>;
}

describe("lazyWithPreload", () => {
  it("shows the Suspense fallback, then the component once the chunk resolves", async () => {
    let resolve!: (value: { default: typeof Hello }) => void;
    const Lazy = lazyWithPreload(() => new Promise<{ default: typeof Hello }>((r) => { resolve = r; }));

    render(
      <Suspense fallback={<PanelFallback />}>
        <Lazy name="world" />
      </Suspense>,
    );
    expect(screen.getByTestId("lazy-fallback").textContent).toBe("Loading…");
    expect(screen.queryByText("hello world")).toBeNull();

    await act(async () => {
      resolve({ default: Hello });
    });
    expect(await screen.findByText("hello world")).toBeTruthy();
    expect(screen.queryByTestId("lazy-fallback")).toBeNull();
  });

  it("shares one import between preload() calls and rendering", async () => {
    const load = vi.fn(() => Promise.resolve({ default: Hello }));
    const Lazy = lazyWithPreload(load);

    await Lazy.preload();
    await Lazy.preload();
    render(
      <Suspense fallback={null}>
        <Lazy name="again" />
      </Suspense>,
    );
    expect(await screen.findByText("hello again")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("swallows a failed prefetch and retries the import on the next preload", async () => {
    const load = vi
      .fn<() => Promise<{ default: typeof Hello }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ default: Hello });
    const Lazy = lazyWithPreload(load);

    await expect(Lazy.preload()).resolves.toBeUndefined();
    await Lazy.preload();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("scheduleIdlePrefetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs the loaders one at a time on idle ticks", async () => {
    const order: string[] = [];
    const a = vi.fn(async () => { order.push("a"); });
    const b = vi.fn(async () => { order.push("b"); });

    scheduleIdlePrefetch([a, b]);
    expect(a).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);
    expect(order).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(order).toEqual(["a", "b"]);
  });

  it("stops when cancelled", async () => {
    const a = vi.fn(async () => undefined);
    const cancel = scheduleIdlePrefetch([a]);
    cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(a).not.toHaveBeenCalled();
  });

  it("does nothing on Save-Data connections", async () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    try {
      const a = vi.fn(async () => undefined);
      scheduleIdlePrefetch([a]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(a).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "connection");
    }
  });
});
