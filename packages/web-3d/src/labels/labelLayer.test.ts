import { PerspectiveCamera } from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { LabelLayer, projectLabels, type LabelPlacement, type LabelSpec } from "./labelLayer";

function camera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(30, 16 / 9, 1, 2000);
  cam.position.set(60, 60, 60);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

const spec = (i: number, over: Partial<LabelSpec> = {}): LabelSpec => ({ id: `l${i}`, kind: "datacenter", text: `DC ${i}`, x: (i % 20) - 10, y: 2, z: Math.floor(i / 20) - 10, ...over });

let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.replaceChildren(container);
});

describe("projectLabels", () => {
  it("places an on-screen anchor and hides one behind the camera or off screen", () => {
    const cam = camera();
    const out: LabelPlacement[] = [];
    projectLabels([{ x: 0, y: 0, z: 0 }, { x: 500, y: 0, z: -500 }, { x: 200, y: 0, z: 200 }], cam, 1600, 900, [], out);
    expect(out[0]!.visible).toBe(true);
    expect(out[0]!.x).toBeCloseTo(800, 0);
    expect(out[0]!.y).toBeCloseTo(450, 0);
    expect(out[1]!.visible).toBe(false); // way off to the side
    expect(out[2]!.visible).toBe(false); // behind the camera
  });

  it("hides labels that would sit under a HUD panel", () => {
    const cam = camera();
    const out: LabelPlacement[] = [];
    const centre = { x: 0, y: 0, z: 0 };
    projectLabels([centre], cam, 1600, 900, [{ left: 700, top: 440, right: 900, bottom: 600 }], out);
    expect(out[0]!.visible).toBe(false);
    projectLabels([centre], cam, 1600, 900, [{ left: 0, top: 0, right: 1600, bottom: 56 }], out); // the top bar
    expect(out[0]!.visible).toBe(true);
    projectLabels([{ x: 0, y: 8, z: 0 }], cam, 1600, 900, [{ left: 0, top: 0, right: 1600, bottom: 400 }], out);
    expect(out[0]!.visible).toBe(false); // high up: under the top bar region
  });

  it("projects 2,000 labels in well under 1 ms per camera move", () => {
    const cam = camera();
    const specs = Array.from({ length: 2000 }, (_, i) => spec(i));
    const occluders = [{ left: 0, top: 0, right: 1600, bottom: 56 }, { left: 0, top: 100, right: 200, bottom: 400 }, { left: 1300, top: 600, right: 1600, bottom: 900 }];
    const out: LabelPlacement[] = [];
    projectLabels(specs, cam, 1600, 900, occluders, out); // warm-up
    // Median of many camera moves, so a single GC pause or a slow shared CI runner under coverage can't flake it.
    const samples: number[] = [];
    for (let i = 0; i < 60; i++) {
      cam.position.x += 0.1;
      cam.lookAt(0, 0, 0);
      const start = performance.now();
      projectLabels(specs, cam, 1600, 900, occluders, out);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    expect(samples[Math.floor(samples.length / 2)]).toBeLessThan(1);
  });
});

describe("LabelLayer", () => {
  it("uses a fixed pool: more candidates than capacity keep the highest priorities and never add DOM", () => {
    const layer = new LabelLayer(container, { capacity: 4 });
    expect(container.children).toHaveLength(4);
    layer.setLabels(Array.from({ length: 50 }, (_, i) => spec(i, { priority: i })));
    expect(container.children).toHaveLength(4);
    expect(layer.labels.map((l) => l.id).sort()).toEqual(["l46", "l47", "l48", "l49"]);
    layer.update(camera(), 1600, 900);
    expect(layer.visibleCount).toBeGreaterThan(0);
  });

  it("keeps an element and skips DOM writes while neither data nor camera changes", () => {
    const layer = new LabelLayer(container, { capacity: 8 });
    const cam = camera();
    const specs = [spec(0, { x: 0, z: 0 }), spec(1, { x: 3, z: 3 })];
    layer.setLabels(specs);
    layer.update(cam, 1600, 900);
    const writes = layer.domWrites;
    const first = layer.elements.find((el) => el.textContent === "DC 0");
    layer.setLabels(specs.map((s) => ({ ...s })));
    layer.update(cam, 1600, 900);
    expect(layer.domWrites).toBe(writes);
    cam.position.x += 5;
    cam.lookAt(0, 0, 0);
    layer.update(cam, 1600, 900);
    expect(layer.domWrites).toBeGreaterThan(writes);
    layer.setLabels([specs[1]!, specs[0]!]); // reorder: same elements
    expect(layer.elements.find((el) => el.textContent === "DC 0")).toBe(first);
  });

  it("hides labels that leave the data set, applies tone / kind and clips against occluders", () => {
    const layer = new LabelLayer(container, { capacity: 4, className: "lbl" });
    const cam = camera();
    layer.setLabels([spec(0, { x: 0, z: 0 }), spec(1, { kind: "alert", tone: "danger", text: "⚠ breach", x: 2, z: 2 })]);
    layer.update(cam, 1600, 900);
    const alert = layer.elements.find((el) => el.textContent === "⚠ breach")!;
    expect(alert.dataset.kind).toBe("alert");
    expect(alert.dataset.tone).toBe("danger");
    expect(alert.className).toBe("lbl");
    expect(layer.visibleCount).toBe(2);
    layer.setOccluders([{ left: 0, top: 0, right: 1600, bottom: 900 }]);
    layer.update(cam, 1600, 900);
    expect(layer.visibleCount).toBe(0);
    layer.setOccluders([]);
    layer.setLabels([spec(0, { x: 0, z: 0 })]);
    layer.update(cam, 1600, 900);
    expect(layer.visibleCount).toBe(1);
  });

  it("dispose removes the pool", () => {
    const layer = new LabelLayer(container, { capacity: 3 });
    layer.dispose();
    expect(container.children).toHaveLength(0);
  });
});

describe("LabelLayer collision avoidance", () => {
  it("separates opted-in labels that would overlap and swaps in the compact text when needed; others are untouched", () => {
    const cam = camera();
    const layer = new LabelLayer(container, { capacity: 4 });
    // Two nearly coincident region labels (opted in) and one datacenter label at the same spot (not opted in).
    layer.setLabels([
      { id: "a", kind: "region", text: "AAA · Alpha city", x: 0, y: 2, z: 0, priority: 9, avoidOverlap: true, compactText: "AAA" },
      { id: "b", kind: "region", text: "BBB · Beta city", x: 0.2, y: 2, z: 0, priority: 5, avoidOverlap: true, compactText: "BBB" },
      { id: "c", kind: "datacenter", text: "plain", x: 0, y: 2, z: 0 },
    ]);
    layer.update(cam, 1600, 900);
    const [a, b, c] = layer.elements;
    const transform = (el: HTMLElement) => el.style.transform;
    expect(a!.textContent).toBe("AAA · Alpha city");
    expect(b!.style.display).toBe("");
    expect(transform(b!)).not.toBe(transform(a!)); // moved away from the higher-priority label...
    expect(b!.textContent === "BBB" || b!.textContent === "BBB · Beta city").toBe(true);
    expect(transform(c!)).toBe(transform(a!)); // ...while a label that did not opt in stays where it projects
  });

  it("restores the full text once nothing collides any more", () => {
    const cam = camera();
    const layer = new LabelLayer(container, { capacity: 2 });
    const pair = (bx: number): LabelSpec[] => [
      { id: "a", kind: "region", text: "AAA · Alpha city", x: 0, y: 2, z: 0, priority: 9, avoidOverlap: true, compactText: "AAA" },
      { id: "b", kind: "region", text: "BBB · Beta city", x: bx, y: 2, z: 0, priority: 5, avoidOverlap: true, compactText: "BBB" },
    ];
    layer.setLabels(pair(1));
    layer.update(cam, 1600, 900);
    expect(layer.elements[1]!.textContent).toBe("BBB");
    layer.setLabels(pair(30));
    layer.update(cam, 1600, 900);
    expect(layer.elements[1]!.textContent).toBe("BBB · Beta city");
  });
});

describe("LabelLayer: hit-test attribute", () => {
  it("tags each assigned element with its label id and clears it when the label goes away", () => {
    const container = document.createElement("div");
    const layer = new LabelLayer(container, { capacity: 3 });
    layer.setLabels([
      { id: "region:a", kind: "region", text: "A", x: 0, y: 0, z: 0 },
      { id: "region:b", kind: "region", text: "B", x: 1, y: 0, z: 0 },
    ]);
    const ids = () => layer.elements.map((el) => el.dataset.labelId ?? null);
    expect(ids().filter(Boolean).sort()).toEqual(["region:a", "region:b"]);
    layer.setLabels([{ id: "region:b", kind: "region", text: "B", x: 1, y: 0, z: 0 }]);
    expect(ids().filter(Boolean)).toEqual(["region:b"]);
  });
});
