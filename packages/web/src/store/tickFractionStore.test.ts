import { afterEach, describe, expect, it, vi } from "vitest";
import { getTickFraction, setTickFraction, subscribeTickFraction } from "./tickFractionStore.js";

afterEach(() => setTickFraction(0));

describe("tickFractionStore (imperative access)", () => {
  it("exposes the current fraction and notifies subscribers only on change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeTickFraction(listener);
    setTickFraction(0.25);
    expect(getTickFraction()).toBe(0.25);
    expect(listener).toHaveBeenCalledTimes(1);
    setTickFraction(0.25);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setTickFraction(0.5);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getTickFraction()).toBe(0.5);
  });
});
