import { describe, expect, it } from "vitest";
import { layoutPlaceholderBoxes, SPIKE_BOX_COUNT } from "./placeholderBoxes.js";

describe("layoutPlaceholderBoxes", () => {
  const options = { count: SPIKE_BOX_COUNT, columns: 100, spacing: 2 };

  it("produces one 4x4 matrix and one colour per box", () => {
    const layout = layoutPlaceholderBoxes(options);
    expect(layout.matrices).toHaveLength(SPIKE_BOX_COUNT * 16);
    expect(layout.colors).toHaveLength(SPIKE_BOX_COUNT * 3);
  });

  it("is deterministic for a seed and differs across seeds", () => {
    const a = layoutPlaceholderBoxes(options);
    const b = layoutPlaceholderBoxes(options);
    const c = layoutPlaceholderBoxes({ ...options, seed: 2 });
    expect(Array.from(a.matrices)).toEqual(Array.from(b.matrices));
    expect(Array.from(a.matrices)).not.toEqual(Array.from(c.matrices));
  });

  it("centres the grid on the origin and rests boxes on the ground", () => {
    const layout = layoutPlaceholderBoxes({ count: 4, columns: 2, spacing: 10 });
    const xs = [0, 1, 2, 3].map((i) => layout.matrices[i * 16 + 12]!);
    expect(Math.min(...xs)).toBeCloseTo(-5);
    expect(Math.max(...xs)).toBeCloseTo(5);
    for (let i = 0; i < 4; i += 1) {
      expect(layout.matrices[i * 16 + 13]).toBeCloseTo(layout.matrices[i * 16 + 5]! / 2);
    }
    expect(layout.halfExtent).toEqual({ x: 10, z: 10 });
  });
});
