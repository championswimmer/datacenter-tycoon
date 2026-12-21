import { describe, expect, it } from "vitest";
import { LABEL_HIT_PAD_PX, pickRegionLabel } from "./labelHit";

function label(root: HTMLElement, id: string, rect: { left: number; top: number; width: number; height: number }, kind = "region", hidden = false): HTMLElement {
  const el = document.createElement("div");
  el.dataset.kind = kind;
  el.dataset.labelId = id;
  if (hidden) el.style.display = "none";
  el.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
  root.appendChild(el);
  return el;
}

describe("pickRegionLabel", () => {
  it("resolves a point inside a region label (with a few px of reach) to that region", () => {
    const root = document.createElement("div");
    label(root, "region:us_east", { left: 100, top: 100, width: 80, height: 22 });
    expect(pickRegionLabel(root, 120, 110)).toEqual({ kind: "region", regionId: "us_east" });
    expect(pickRegionLabel(root, 100 - LABEL_HIT_PAD_PX, 100)).toEqual({ kind: "region", regionId: "us_east" });
    expect(pickRegionLabel(root, 100 - LABEL_HIT_PAD_PX - 1, 110)).toBeNull();
    expect(pickRegionLabel(root, 120, 200)).toBeNull();
  });

  it("ignores hidden labels, non-region labels and zero-size boxes", () => {
    const root = document.createElement("div");
    label(root, "region:a", { left: 0, top: 0, width: 50, height: 20 }, "region", true);
    label(root, "dc:b", { left: 0, top: 0, width: 50, height: 20 }, "datacenter");
    label(root, "region:c", { left: 0, top: 0, width: 0, height: 0 });
    expect(pickRegionLabel(root, 10, 10)).toBeNull();
  });

  it("the topmost (last) label wins where two overlap", () => {
    const root = document.createElement("div");
    label(root, "region:a", { left: 0, top: 0, width: 60, height: 20 });
    label(root, "region:b", { left: 30, top: 0, width: 60, height: 20 });
    expect(pickRegionLabel(root, 40, 10)).toEqual({ kind: "region", regionId: "b" });
    expect(pickRegionLabel(root, 10, 10)).toEqual({ kind: "region", regionId: "a" });
  });
});
