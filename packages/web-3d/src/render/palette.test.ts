import { describe, expect, it } from "vitest";
import { BoxGeometry } from "three";
import {
  PALETTE,
  PALETTE_GRID,
  PALETTE_SIZE,
  SWATCH_NAMES,
  buildPaletteBytes,
  createPaletteTexture,
  paintGeometry,
  swatchColor,
  swatchIndex,
  swatchUv,
} from "./palette";
import {
  MaterialRegistry,
  countDrawCallsByMaterial,
  createMaterialLibrary,
  disposeSharedMaterials,
  getMaterialRegistry,
  getMaterials,
  usesOnlyRegisteredMaterials,
} from "./materials";
import { box, instancesFrom, meshOf, mergeParts, groupOf } from "./geo";

describe("palette atlas (#105)", () => {
  it("fits the grid and has unique, valid hex swatches", () => {
    expect(SWATCH_NAMES.length).toBeLessThanOrEqual(PALETTE_SIZE);
    for (const hex of Object.values(PALETTE)) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(Object.values(PALETTE)).size).toBe(SWATCH_NAMES.length);
  });

  it("covers the cover-art groups the issue names", () => {
    for (const n of ["grass", "sun", "sky", "asphalt", "concrete", "wood", "rackBody", "ledCompute", "ledMemory", "ledStorage", "ledGpu", "warning", "repair"] as const) {
      expect(SWATCH_NAMES).toContain(n);
    }
  });

  it("generates a 16x16 nearest-filtered DataTexture whose cells hold the swatch colours", () => {
    const tex = createPaletteTexture();
    expect(tex.image.width).toBe(PALETTE_GRID);
    expect(tex.image.height).toBe(PALETTE_GRID);
    const bytes = buildPaletteBytes();
    const i = swatchIndex("grass");
    expect([bytes[i * 4], bytes[i * 4 + 1], bytes[i * 4 + 2]]).toEqual([0x63, 0xbf, 0x3f]);
    expect(bytes[i * 4 + 3]).toBe(255);
  });

  it("maps swatch names to the centre of their atlas cell", () => {
    const [u, v] = swatchUv("sky");
    const idx = swatchIndex("sky");
    expect(u).toBeCloseTo(((idx % 16) + 0.5) / 16);
    expect(v).toBeCloseTo((Math.floor(idx / 16) + 0.5) / 16);
    expect(() => swatchIndex("nope" as never)).toThrow();
    expect(swatchColor("white").r).toBeGreaterThan(0.9);
  });

  it("paints every vertex of a geometry to one swatch", () => {
    const g = paintGeometry(new BoxGeometry(1, 1, 1), "wood");
    const uv = g.getAttribute("uv");
    const [u, v] = swatchUv("wood");
    for (let i = 0; i < uv.count; i += 1) {
      expect(uv.getX(i)).toBeCloseTo(u);
      expect(uv.getY(i)).toBeCloseTo(v);
    }
  });
});

describe("material library (#105)", () => {
  it("shares a singleton library and registers each material once", () => {
    disposeSharedMaterials();
    const a = getMaterials();
    expect(getMaterials()).toBe(a);
    const reg = getMaterialRegistry();
    expect(reg.names().sort()).toEqual(["emissive", "glass", "palette", "palette-double"]);
    expect(reg.has(a.palette)).toBe(true);
    expect(a.glass.transparent).toBe(true);
    expect(a.glass.depthWrite).toBe(false);
    expect(a.emissive.toneMapped).toBe(false);
    disposeSharedMaterials();
    expect(getMaterials()).not.toBe(a);
  });

  it("creates independent libraries on demand", () => {
    const reg = new MaterialRegistry();
    const lib = createMaterialLibrary(reg);
    expect(reg.size).toBe(4);
    expect(lib.palette.map).toBe(lib.paletteTexture);
    reg.dispose();
    expect(reg.size).toBe(0);
  });

  it("tracks draw calls per material, one per instanced mesh regardless of instance count", () => {
    const m = getMaterials();
    const geo = mergeParts([box(1, 1, 1, "wood"), box(1, 1, 1, "grass", { x: 2 })]);
    const root = groupOf(
      "root",
      meshOf(geo, m.palette),
      instancesFrom(geo, m.palette, Array.from({ length: 500 }, (_, i) => ({ x: i, z: 0 }))),
      meshOf(geo, m.glass),
    );
    const report = countDrawCallsByMaterial(root);
    expect(report.total).toBe(3);
    expect(report.materialCount).toBe(2);
    expect(report.byName["palette"]).toBe(2);
    expect(report.byName["glass"]).toBe(1);
    expect(usesOnlyRegisteredMaterials(root)).toBe(true);
    root.children[0]!.visible = false;
    expect(countDrawCallsByMaterial(root).total).toBe(2);
  });
});
