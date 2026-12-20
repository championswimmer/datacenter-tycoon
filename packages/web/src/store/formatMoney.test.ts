import { describe, expect, it } from "vitest";
import { formatMoney, formatMoneyExact } from "./formatMoney.js";

describe("formatMoney", () => {
  it("puts the minus sign before the currency symbol", () => {
    expect(formatMoney(-9888.79)).toBe("-$9.9K");
    expect(formatMoney(-988.79)).toBe("-$988.79");
    expect(formatMoney(-1_234_567)).toBe("-$1.23M");
    expect(formatMoney(-9888.79)).not.toContain("$-");
  });

  it("abbreviates by magnitude", () => {
    expect(formatMoney(0)).toBe("$0");
    expect(formatMoney(950)).toBe("$950");
    expect(formatMoney(12_345)).toBe("$12.3K");
    expect(formatMoney(4_977_180_000)).toBe("$4977.18M");
    expect(formatMoney(1_000_000)).toBe("$1.00M");
  });

  it("shows an explicit + for non-negative amounts only when asked", () => {
    expect(formatMoney(0, { showSign: true })).toBe("+$0");
    expect(formatMoney(2500, { showSign: true })).toBe("+$2.5K");
    expect(formatMoney(-2500, { showSign: true })).toBe("-$2.5K");
    expect(formatMoney(2500)).toBe("$2.5K");
  });

  it("does not print a minus for an amount that rounds to zero", () => {
    expect(formatMoney(-0.0001)).toBe("$0");
    expect(formatMoney(-0)).toBe("$0");
  });
});

describe("formatMoneyExact", () => {
  it("never abbreviates and keeps the sign before the symbol", () => {
    expect(formatMoneyExact(-9888.79)).toBe("-$9,888.79");
    expect(formatMoneyExact(9888.79)).toBe("$9,888.79");
    expect(formatMoneyExact(-1_234_567)).toBe("-$1,234,567");
    expect(formatMoneyExact(1500, { showSign: true })).toBe("+$1,500");
    expect(formatMoneyExact(-1500, { showSign: true })).toBe("-$1,500");
  });
});
