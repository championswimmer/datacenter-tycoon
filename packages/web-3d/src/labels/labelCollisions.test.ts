import { describe, expect, it } from "vitest";
import { estimateLabelWidth, resolveLabelOverlaps, type LabelBox, type ResolvedLabel } from "./labelCollisions";

const view = { width: 800, height: 600 };
const box = (id: string, x: number, y: number, over: Partial<LabelBox> = {}): LabelBox => ({ id, x, y, width: 100, height: 22, compactWidth: 40, priority: 5, ...over });

function rectOf(label: ResolvedLabel, boxes: readonly LabelBox[]) {
  const b = boxes.find((candidate) => candidate.id === label.id)!;
  const width = label.compact ? b.compactWidth! : b.width;
  return { left: label.x - width / 2, right: label.x + width / 2, top: label.y - b.height, bottom: label.y };
}

function expectNoOverlap(labels: readonly ResolvedLabel[], boxes: readonly LabelBox[]): void {
  const shown = labels.filter((l) => l.visible).map((l) => rectOf(l, boxes));
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i]!;
      const b = shown[j]!;
      const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      expect(apart).toBe(true);
    }
  }
}

describe("resolveLabelOverlaps", () => {
  it("leaves labels that do not collide exactly where they are, with their full text", () => {
    const boxes = [box("a", 100, 100), box("b", 400, 100), box("c", 100, 300)];
    const out = resolveLabelOverlaps(boxes, view);
    expect(out.every((l) => l.visible && !l.compact)).toBe(true);
    expect(out.map((l) => [l.x, l.y])).toEqual([[100, 100], [400, 100], [100, 300]]);
  });

  it("when two labels collide the lower-priority one gives way: it never moves the higher-priority one", () => {
    const boxes = [box("low", 105, 100, { priority: 5 }), box("high", 100, 100, { priority: 9 })];
    const out = resolveLabelOverlaps(boxes, view);
    const high = out.find((l) => l.id === "high")!;
    const low = out.find((l) => l.id === "low")!;
    expect([high.x, high.y, high.compact]).toEqual([100, 100, false]);
    expect(low.visible).toBe(true);
    expect(low.compact || low.y !== 100).toBe(true);
    expectNoOverlap(out, boxes);
  });

  it("ties keep input order, so the result is deterministic", () => {
    const boxes = [box("first", 100, 100), box("second", 100, 100)];
    const a = resolveLabelOverlaps(boxes, view);
    const b = resolveLabelOverlaps(boxes, view);
    expect(a).toEqual(b);
    expect(a[0]!.y).toBe(100);
    expect(a[1]!.compact || a[1]!.y !== 100).toBe(true);
  });

  it("prefers the compact text in place over a nudged full label when the compact one already fits", () => {
    // 'b' overlaps 'a' only on the right half: the code alone fits beside it, in place.
    const boxes = [box("a", 100, 100), box("b", 175, 100)];
    const b = resolveLabelOverlaps(boxes, view)[1]!;
    expect(b.compact).toBe(true);
    expect(b.y).toBe(100);
    expect(b.visible).toBe(true);
  });

  it("stacks a label that has no compact form above its neighbour", () => {
    const boxes = [box("a", 100, 100, { compactWidth: undefined }), box("b", 110, 100, { compactWidth: undefined })];
    const out = resolveLabelOverlaps(boxes, view);
    expect(out[1]!.visible).toBe(true);
    expect(out[1]!.compact).toBe(false);
    expect(out[1]!.y).toBeLessThan(100);
    expectNoOverlap(out, boxes);
  });

  it("keeps every label of a dense cluster readable and never overlapping", () => {
    // The world map on a phone: eight pins within a couple of label widths.
    const boxes = Array.from({ length: 8 }, (_, i) => box(`r${i}`, 200 + (i % 4) * 22, 300 + Math.floor(i / 4) * 10, { priority: 5 + (i % 3) }));
    const out = resolveLabelOverlaps(boxes, view);
    expect(out.filter((l) => l.visible).length).toBeGreaterThanOrEqual(6);
    expectNoOverlap(out, boxes);
  });

  it("hides a label that cannot be placed anywhere rather than drawing it on top", () => {
    const boxes = [box("a", 100, 100, { priority: 9 }), box("b", 100, 100, { compactWidth: undefined })];
    const out = resolveLabelOverlaps(boxes, { ...view, height: 100 }, );
    // Cramped viewport: nothing above (top margin) and nothing below the anchor.
    expect(out[0]!.visible).toBe(true);
    expect(out[1]!.visible).toBe(false);
  });

  it("shifts a label that would hang off the viewport edge back inside", () => {
    const out = resolveLabelOverlaps([box("edge", 5, 100), box("right", 796, 200)], view);
    expect(out[0]!.x).toBeGreaterThanOrEqual(4 + 50);
    expect(out[1]!.x).toBeLessThanOrEqual(800 - 4 - 50);
  });

  it("estimates wider boxes for longer text", () => {
    expect(estimateLabelWidth("DUB · Dublin")).toBeGreaterThan(estimateLabelWidth("DUB"));
  });
});
