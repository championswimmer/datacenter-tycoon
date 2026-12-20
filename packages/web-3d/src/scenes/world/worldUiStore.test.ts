import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getWorldUi,
  resetWorldUi,
  setHighlightedContract,
  setWorldUi,
  subscribeWorldUi,
} from "./worldUiStore";

afterEach(() => {
  resetWorldUi();
});

describe("world UI store", () => {
  it("notifies only on real changes (including array contents)", () => {
    const listener = vi.fn();
    const off = subscribeWorldUi(listener);
    setWorldUi({ selectedRegionId: "us_east" });
    setWorldUi({ selectedRegionId: "us_east" });
    setWorldUi({ highlightedRegionIds: ["a", "b"] });
    setWorldUi({ highlightedRegionIds: ["a", "b"] });
    setWorldUi({ highlightedRegionIds: null });
    expect(listener).toHaveBeenCalledTimes(3);
    off();
    setHighlightedContract("c1");
    expect(listener).toHaveBeenCalledTimes(3);
    expect(getWorldUi().highlightedContractId).toBe("c1");
  });
});
