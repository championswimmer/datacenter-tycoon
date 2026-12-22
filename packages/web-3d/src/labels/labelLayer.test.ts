import { OrthographicCamera, PerspectiveCamera } from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { barsBlockHeight, groundScale, LabelLayer, projectLabels, type LabelBar, type LabelPlacement, type LabelSpec } from "./labelLayer";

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

describe("LabelLayer bar blocks (#179)", () => {
  const bar = (id: string, length: number, over: Partial<LabelBar> = {}): LabelBar => ({ id, short: id.slice(0, 2).toUpperCase(), length, color: "rgb(58, 178, 84)", title: `${id}: ${Math.round(length * 100)}`, ...over });
  const withBars = (id: string, x: number, bars: readonly LabelBar[], over: Partial<LabelSpec> = {}): LabelSpec => ({
    id,
    kind: "region",
    text: "AAA · Alpha city",
    compactText: "AAA",
    x,
    y: 2,
    z: 0,
    priority: 5,
    avoidOverlap: true,
    bars,
    ...over,
  });
  const rows = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('[data-part="bar"]')];
  const fillOf = (row: HTMLElement): HTMLElement => row.querySelector("i")!;

  it("builds the rows once per pooled element and updates them in place without touching the text", () => {
    const layer = new LabelLayer(container, { capacity: 2 });
    const cam = camera();
    layer.setLabels([withBars("a", 0, [bar("power", 0.4), bar("wage", 1, { color: "red" })])]);
    layer.update(cam, 1600, 900);
    const el = layer.elements[0]!;
    const first = rows(el);
    expect(first).toHaveLength(2);
    expect(el.textContent).toBe("AAA · Alpha city"); // the glyphs are CSS-drawn (data-g): no stray text in the label
    expect(fillOf(first[0]!).style.width).toBe("40%");
    expect(fillOf(first[1]!).style.background).toBe("red");
    expect(first[1]!.title).toBe("wage: 100");
    expect(el.title).toBe("power: 40\nwage: 100");
    expect(el.dataset.bars).toBe("1");

    const writes = layer.domWrites;
    layer.setLabels([withBars("a", 0, [bar("power", 0.4), bar("wage", 1, { color: "red" })])]); // identical data: nothing to do
    layer.update(cam, 1600, 900);
    expect(layer.domWrites).toBe(writes);

    layer.setLabels([withBars("a", 0, [bar("power", 0.7), bar("wage", 1, { color: "red" })])]);
    layer.update(cam, 1600, 900);
    expect(rows(el)).toEqual(first); // same row elements
    expect(fillOf(first[0]!).style.width).toBe("70%");
    expect(layer.domWrites - writes).toBeLessThanOrEqual(3); // the width and the title, not a rebuild
    expect(el.children).toHaveLength(2); // text + bar block
  });

  it("emphasises one row and collapses extra rows when the bar set shrinks, then removes the block", () => {
    const layer = new LabelLayer(container, { capacity: 1 });
    const cam = camera();
    layer.setLabels([withBars("a", 0, [bar("a1", 0.5, { emphasis: true }), bar("a2", 0.5), bar("a3", 0.5)])]);
    layer.update(cam, 1600, 900);
    const el = layer.elements[0]!;
    expect(rows(el).map((r) => r.dataset.active)).toEqual(["1", undefined, undefined]);
    layer.setLabels([withBars("a", 0, [bar("a1", 0.5)])]);
    layer.update(cam, 1600, 900);
    expect(rows(el).map((r) => r.style.display)).toEqual(["", "none", "none"]);
    expect(rows(el)[0]!.dataset.active).toBeUndefined();
    layer.setLabels([withBars("a", 0, [])]);
    layer.update(cam, 1600, 900);
    expect(el.dataset.bars).toBeUndefined();
    expect(el.title).toBe("");
  });

  it("the collision size includes the bars: a neighbour right above the text line forces the ladder down", () => {
    const cam = camera();
    const barsFour = [bar("p", 0.5), bar("w", 0.5), bar("t", 0.5), bar("s", 0.5)];
    const layer = new LabelLayer(container, { capacity: 2 });
    // "b" is anchored a text-line above "a" (about 25 px at this zoom): overlapping a's bar block, not a's text.
    const pair = (aBars: readonly LabelBar[]): LabelSpec[] => [
      withBars("a", 0, aBars, { priority: 9 }),
      { id: "b", kind: "region", text: "BBB · Beta city", compactText: "BBB", x: 0, y: 2.9, z: 0, priority: 5, avoidOverlap: true },
    ];
    layer.setLabels(pair([]));
    layer.update(cam, 1600, 900);
    const [, plainB] = layer.elements;
    const plainTransform = plainB!.style.transform;
    layer.setLabels(pair(barsFour));
    layer.update(cam, 1600, 900);
    const [a, b] = layer.elements;
    expect(a!.dataset.bars).toBe("1"); // the higher-priority label keeps its bars
    expect(b!.style.transform === plainTransform && b!.textContent === "BBB · Beta city").toBe(false); // and the neighbour had to give way
  });

  it("ladder in the layer: compact text with bars, then compact text without bars, then hidden", () => {
    const cam = camera();
    const barsThree = [bar("p", 0.5), bar("w", 0.5), bar("t", 0.5)];
    const blocker = (x: number, y: number, z: number): LabelSpec => ({ id: `blk${x}${y}`, kind: "region", text: "BLOCKER BLOCKER BLOCKER", x, y, z, priority: 99, avoidOverlap: true });
    const layer = new LabelLayer(container, { capacity: 8 });
    layer.setLabels([withBars("a", 0, barsThree, { priority: 1 })]);
    layer.update(cam, 1600, 900);
    const el = layer.elements[0]!;
    expect(el.dataset.bars).toBe("1");
    expect(el.textContent).toBe("AAA · Alpha city");
    // A blocker on the same pin: the label has to move or shrink, but is still drawn.
    layer.setLabels([blocker(0, 2, 0), withBars("a", 0, barsThree, { priority: 1 })]);
    layer.update(cam, 1600, 900);
    const tight = layer.elements[layer.labels.findIndex((l) => l.id === "a")]!;
    expect(tight.style.display).toBe("");
    // Wall of blockers all around: bars dropped before the label is hidden (when it still fits at all).
    layer.setLabels([
      blocker(0, 2, 0),
      blocker(0, 3, 0),
      blocker(0, 4, 0),
      blocker(0, 1, 0),
      blocker(0, 0, 0),
      withBars("a", 0, barsThree, { priority: 1 }),
    ]);
    layer.update(cam, 1600, 900);
    const idx = layer.labels.findIndex((l) => l.id === "a");
    const crowded = layer.elements[idx]!;
    if (crowded.style.display !== "none") expect(crowded.dataset.bars === "1" && crowded.textContent === "AAA · Alpha city").toBe(false);
    else expect(layer.visibleCount).toBeLessThan(layer.labels.length);
  });

  it("the bar block lives inside the label element that carries the hit-test id, so label hit testing measures the taller box", () => {
    const layer = new LabelLayer(container, { capacity: 1 });
    layer.setLabels([withBars("region:a", 0, [bar("p", 0.5), bar("w", 0.5)])]);
    layer.update(camera(), 1600, 900);
    const el = layer.elements[0]!;
    expect(el.dataset.labelId).toBe("region:a");
    expect(el.dataset.kind).toBe("region");
    expect(el.querySelector('[data-part="bars"]')!.parentElement).toBe(el);
  });

  it("projectLabels clips the taller box (text + bars) against a HUD panel", () => {
    const cam = camera();
    const out: LabelPlacement[] = [];
    const centre = { x: 0, y: 0, z: 0 };
    const occluder = { left: 0, top: 0, right: 1600, bottom: 450 - 30 }; // ends 30 px above the anchor
    projectLabels([centre], cam, 1600, 900, [occluder], out);
    expect(out[0]!.visible).toBe(true); // a 24 px text label clears it
    projectLabels([{ ...centre, bars: [bar("p", 1), bar("w", 1), bar("t", 1)] }], cam, 1600, 900, [occluder], out);
    expect(out[0]!.visible).toBe(false); // with its bars it would run under it
  });
});

describe("zoomed-out level of detail", () => {
  /** An orthographic camera `metres` tall on screen (1 unit = 1 m), looking down the diagonal like the district. */
  function ortho(metres: number): OrthographicCamera {
    const cam = new OrthographicCamera(-metres, metres, metres / 2, -metres / 2, 1, 4000);
    cam.position.set(300, 300, 300);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return cam;
  }

  it("measures the ground scale of an orthographic camera in px per metre (a perspective camera has none)", () => {
    expect(groundScale(ortho(500), 800)).toBeCloseTo(800 / 500, 9);
    expect(groundScale(camera(), 800)).toBe(Number.POSITIVE_INFINITY);
  });

  it("shows the short text below the scale and the full text above it, with nothing colliding", () => {
    const layer = new LabelLayer(container, { capacity: 4 });
    layer.setLabels([spec(1, { text: "Warehouse Datacenter", compactText: "Warehouse", compactBelowScale: 0.6, avoidOverlap: true, x: 0, z: 0 })]);
    const text = () => layer.elements[0]!.firstElementChild!.textContent;
    layer.update(ortho(2000), 1000, 800); // 0.4 px/m
    expect(text()).toBe("Warehouse");
    expect(layer.visibleCount).toBe(1);
    layer.update(ortho(1000), 1000, 800); // 0.8 px/m
    expect(text()).toBe("Warehouse Datacenter");
  });
});
