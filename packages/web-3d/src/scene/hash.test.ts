import { describe, expect, it } from "vitest";
import { hash01, hash32 } from "./hash.js";

describe("hash", () => {
  it("is deterministic and order-sensitive", () => {
    expect(hash32(1, 2, 3)).toBe(hash32(1, 2, 3));
    expect(hash32(1, 2, 3)).not.toBe(hash32(3, 2, 1));
  });

  it("maps to [0, 1)", () => {
    for (let i = 0; i < 1000; i += 1) {
      const v = hash01(7, i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
