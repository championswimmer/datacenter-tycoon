import { describe, expect, it } from "vitest";
import {
  EMPTY_RANGE,
  VIRTUALIZE_MIN_SLOTS,
  isUnlaidOut,
  rangeContains,
  shouldVirtualizeFloor,
  visibleIndexRange,
} from "./virtualization.js";

describe("shouldVirtualizeFloor", () => {
  it("only windows floors above the slot threshold", () => {
    expect(VIRTUALIZE_MIN_SLOTS).toBe(120);
    expect(shouldVirtualizeFloor(2, 4)).toBe(false); // garage, 8
    expect(shouldVirtualizeFloor(4, 10)).toBe(false); // warehouse, 40
    expect(shouldVirtualizeFloor(8, 15)).toBe(false); // exactly 120
    expect(shouldVirtualizeFloor(8, 25)).toBe(true); // hyperscale, 200
  });
});

describe("visibleIndexRange", () => {
  const uniform = () => 100;

  it("returns the items intersecting the viewport", () => {
    // items at 0,104,208,... each 100 tall; viewport 250..450
    expect(visibleIndexRange(0, 10, uniform, 4, 250, 450, 0)).toEqual({ start: 2, end: 5 });
  });

  it("widens by the overscan on both sides", () => {
    expect(visibleIndexRange(0, 10, uniform, 4, 250, 450, 200)).toEqual({ start: 0, end: 7 });
  });

  it("accounts for the origin (a scrolled-up list starts above the viewport)", () => {
    expect(visibleIndexRange(-500, 10, uniform, 4, 0, 200, 0)).toEqual({ start: 4, end: 7 });
  });

  it("uses per-item sizes", () => {
    const sizes = [300, 50, 50, 50];
    expect(visibleIndexRange(0, 4, (i) => sizes[i]!, 0, 310, 360, 0)).toEqual({ start: 1, end: 3 });
  });

  it("is empty when the list is entirely off screen, and never exceeds the count", () => {
    expect(visibleIndexRange(5000, 10, uniform, 4, 0, 800, 100)).toEqual(EMPTY_RANGE);
    expect(visibleIndexRange(-5000, 10, uniform, 4, 0, 800, 100)).toEqual(EMPTY_RANGE);
    expect(visibleIndexRange(0, 3, uniform, 4, 0, 5000, 0)).toEqual({ start: 0, end: 3 });
    expect(visibleIndexRange(0, 0, uniform, 4, 0, 800, 0)).toEqual(EMPTY_RANGE);
  });

  it("rangeContains is half-open", () => {
    expect(rangeContains({ start: 2, end: 4 }, 2)).toBe(true);
    expect(rangeContains({ start: 2, end: 4 }, 3)).toBe(true);
    expect(rangeContains({ start: 2, end: 4 }, 4)).toBe(false);
  });

  it("treats an element without a layout box as not laid out", () => {
    expect(isUnlaidOut({ width: 0, height: 0 })).toBe(true);
    expect(isUnlaidOut({ width: 10, height: 0 })).toBe(false);
  });
});
