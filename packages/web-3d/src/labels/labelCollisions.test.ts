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

  describe("bar blocks (#179)", () => {
    const bars = { width: 80, height: 36 };
    const withBars = (id: string, x: number, y: number, over: Partial<LabelBox> = {}): LabelBox => box(id, x, y, { bars, ...over });

    it("keeps the bars and the full text when nothing is in the way, and reports the grown box", () => {
      const [out] = resolveLabelOverlaps([withBars("a", 200, 300)], view);
      expect(out).toMatchObject({ visible: true, compact: false, bars: true, boxWidth: 100, boxHeight: 22 + 36, x: 200, y: 300 });
    });

    it("is at least as wide as the bar block when the text is shorter", () => {
      const [out] = resolveLabelOverlaps([withBars("a", 200, 300, { width: 50, compactWidth: 30 })], view);
      expect(out!.boxWidth).toBe(80);
    });

    it("uses the taller box for collisions: a neighbour that only touches the bars has to give way", () => {
      // "low" sits just above "high"'s text line: clear of a 22 px text box, inside the 58 px text + bars box.
      const high = withBars("high", 200, 300, { priority: 9 });
      const low = box("low", 200, 255, { priority: 1 });
      const plain = resolveLabelOverlaps([{ ...high, bars: undefined }, low], view);
      expect(plain[1]).toMatchObject({ visible: true, y: 255, compact: false });
      const tall = resolveLabelOverlaps([high, low], view);
      expect(tall[0]).toMatchObject({ y: 300, bars: true, boxHeight: 58 });
      expect(tall[1]!.compact || tall[1]!.y !== 255 || !tall[1]!.visible).toBe(true);
    });

    it("ladder: full + bars → compact + bars → compact without bars → hidden", () => {
      const blocker = (id: string, x: number, y: number, w: number, h = 22): LabelBox => box(id, x, y, { width: w, height: h, compactWidth: undefined, priority: 99 });
      const target = withBars("t", 300, 300, { width: 160, compactWidth: 70, priority: 1 });
      const at = (blockers: LabelBox[]) => resolveLabelOverlaps([...blockers, target], view).find((l) => l.id === "t")!;
      expect(at([])).toMatchObject({ visible: true, compact: false, bars: true });
      // Block the wide full-width box on both nudges (right half of it), leaving the narrow compact box clear.
      const rightHalf = [blocker("b0", 390, 300, 60, 58), blocker("b1", 390, 237, 60, 58)];
      expect(at(rightHalf)).toMatchObject({ visible: true, compact: true, bars: true });
      // Now also block the compact + bars boxes (80 wide x 58): only the 22 px text-only box fits.
      const wideBars = [blocker("c0", 300, 290, 80, 20), blocker("c1", 300, 227, 80, 20)];
      const dropped = at(wideBars);
      expect(dropped.visible).toBe(true);
      expect(dropped.bars).toBe(false);
      expect(dropped.compact).toBe(true);
      // Nothing fits at all: hidden.
      const everything = [blocker("w", 300, 590, 790, 580)];
      expect(at(everything).visible).toBe(false);
    });

    it("a label without bars is unchanged by the bars machinery", () => {
      const plain = resolveLabelOverlaps([box("a", 100, 100), box("b", 105, 100, { priority: 1 })], view);
      expect(plain.every((l) => l.bars === false)).toBe(true);
    });
  });

  it("compactOnly (zoomed-out level of detail) never shows the full text, with or without a collision; without a short form it is ignored", () => {
    const alone = resolveLabelOverlaps([box("a", 100, 100, { compactOnly: true })], view)[0]!;
    expect([alone.visible, alone.compact]).toEqual([true, true]);
    const none = resolveLabelOverlaps([box("a", 100, 100, { compactOnly: true, compactWidth: undefined })], view)[0]!;
    expect([none.visible, none.compact]).toEqual([true, false]);
  });

  it("a ring of 12 crowded labels (lots ~44 px apart) ends with no two overlapping and the highest priority kept in place", () => {
    const boxes = Array.from({ length: 12 }, (_, i) => box(`l${i}`, 200 + (i % 4) * 44, 200 + Math.floor(i / 4) * 30, { priority: i === 5 ? 50 : 10, width: 130, compactWidth: 56, compactOnly: true }));
    const out = resolveLabelOverlaps(boxes, view);
    expectNoOverlap(out, boxes);
    const top = out.find((l) => l.id === "l5")!;
    expect([top.visible, top.x, top.y]).toEqual([true, 200 + 44, 200 + 30]);
    expect(out.filter((l) => l.visible).length).toBeGreaterThan(3);
  });
});
