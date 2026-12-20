/** Generators, substation and transformer yard (#110). Sizes come from capacity params (canonical infrastructure views). */
import type { BufferGeometry, Group } from "three";
import { box, cylinder, groupOf, instancesFrom, mergeParts, meshOf, part } from "./geo";
import { getMaterials } from "./materials";
import { BoxGeometry } from "three";

export const GENERATOR_KW_EACH = 40;
export const GENERATOR_MAX = 12;
export const TRANSFORMER_KW_EACH = 800;
export const TRANSFORMER_MAX = 6;
const GEN_STEP_X = 4.2;
const TRANSFORMER_STEP = 3.6;

export function generatorCount(onsiteGenerationKw: number): number {
  const kw = Number.isFinite(onsiteGenerationKw) ? Math.max(0, onsiteGenerationKw) : 0;
  return kw <= 0 ? 0 : Math.min(GENERATOR_MAX, Math.max(1, Math.ceil(kw / GENERATOR_KW_EACH)));
}

export function transformerCount(gridImportKw: number): number {
  const kw = Number.isFinite(gridImportKw) ? Math.max(0, gridImportKw) : 0;
  return Math.min(TRANSFORMER_MAX, Math.max(1, Math.ceil(kw / TRANSFORMER_KW_EACH)));
}

/** Container-style gas/diesel generator set with exhaust stack. 3.6 × 1.6, ~2.3 high. */
export function buildGeneratorGeometry(): BufferGeometry {
  return mergeParts([
    box(3.6, 0.25, 1.6, "metalDark"),
    box(3.4, 1.55, 1.5, "orange", { y: 0.25 }),
    box(3.5, 0.12, 1.6, "orangeDark", { y: 1.8 }),
    box(0.9, 1.0, 0.06, "metalDark", { x: -1.0, y: 0.5, z: 0.77 }),
    box(0.9, 0.35, 0.06, "metalLight", { x: 0.7, y: 1.0, z: 0.77 }),
    cylinder(0.14, 0.14, 1.1, "metalDark", { x: 1.3, y: 1.9 }),
    cylinder(0.2, 0.14, 0.12, "black", { x: 1.3, y: 3.0 }),
    box(0.3, 0.3, 0.06, "warning", { x: 1.4, y: 1.35, z: 0.77 }),
  ]);
}

/** Pad transformer: tank with cooling fins and three bushings. 3 × 2 footprint. */
export function buildTransformerGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [
    box(3, 0.2, 2, "concreteDark"),
    box(2.2, 1.4, 1.4, "metal", { y: 0.2 }),
    box(2.4, 0.12, 1.5, "metalDark", { y: 1.6 }),
  ];
  for (let i = 0; i < 6; i += 1) parts.push(box(0.08, 1.2, 0.5, "metalLight", { x: -1.25 - 0.0, y: 0.3, z: -0.75 + i * 0.3 }));
  for (const x of [-0.7, 0, 0.7]) {
    parts.push(cylinder(0.12, 0.16, 0.7, "concreteLight", { x, y: 1.72 }));
    parts.push(cylinder(0.05, 0.05, 0.2, "metalDark", { x, y: 2.42 }));
  }
  return mergeParts(parts);
}

/** Open-frame substation gantry (two pylons and a beam). */
export function buildGantryGeometry(width = 6): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    parts.push(box(0.2, 5, 0.2, "metalDark", { x: sx * width / 2 }));
    parts.push(part(new BoxGeometry(0.08, 5.6, 0.08), "metal", { x: sx * width / 2, y: 2.6, z: 0.3, rx: 0.2 }));
  }
  parts.push(box(width + 0.4, 0.2, 0.2, "metalDark", { y: 5 }));
  for (const x of [-width / 4, 0, width / 4]) parts.push(cylinder(0.08, 0.08, 0.5, "concreteLight", { x: x * 1.3, y: 4.5 }));
  return mergeParts(parts);
}

export interface GeneratorYardLayout {
  count: number;
  cols: number;
  rows: number;
  width: number;
  depth: number;
}

export function generatorYardLayout(onsiteGenerationKw: number): GeneratorYardLayout {
  const count = generatorCount(onsiteGenerationKw);
  if (count === 0) return { count, cols: 0, rows: 0, width: 0, depth: 0 };
  const cols = Math.min(count, 4);
  const rows = Math.ceil(count / cols);
  return { count, cols, rows, width: cols * GEN_STEP_X, depth: rows * 3.2 };
}

/** Generator sets laid out on a pad, count from on-site generation kW. 1 instanced draw call (+1 pad). */
export function buildGeneratorYard(onsiteGenerationKw: number): Group {
  const layout = generatorYardLayout(onsiteGenerationKw);
  const g = groupOf("generator-yard");
  g.userData = { ...layout, onsiteGenerationKw };
  if (layout.count === 0) return g;
  const m = getMaterials().palette;
  g.add(meshOf(mergeParts([box(layout.width + 1, 0.12, layout.depth + 1, "concrete")]), m, "generator-pad"));
  g.add(
    instancesFrom(
      buildGeneratorGeometry(),
      m,
      Array.from({ length: layout.count }, (_, i) => ({
        x: -layout.width / 2 + GEN_STEP_X / 2 + (i % layout.cols) * GEN_STEP_X,
        y: 0.12,
        z: -layout.depth / 2 + 1.6 + Math.floor(i / layout.cols) * 3.2,
      })),
      "generators",
    ),
  );
  return g;
}

export interface SubstationLayout {
  transformers: number;
  width: number;
  depth: number;
}

export function substationLayout(gridImportKw: number): SubstationLayout {
  const transformers = transformerCount(gridImportKw);
  return { transformers, width: Math.max(8, transformers * TRANSFORMER_STEP + 3), depth: 8 };
}

/** Substation: gravel pad, gantry, a row of instanced transformers (count from grid import capacity) and a perimeter fence. */
export function buildSubstation(gridImportKw: number): Group {
  const layout = substationLayout(gridImportKw);
  const m = getMaterials().palette;
  const g = groupOf("substation");
  g.userData = { ...layout, gridImportKw };
  const fence: BufferGeometry[] = [];
  const hw = layout.width / 2;
  const hd = layout.depth / 2;
  fence.push(box(layout.width, 0.1, layout.depth, "concreteDark"));
  for (let x = -hw; x <= hw + 0.01; x += 1.5) for (const z of [-hd, hd]) fence.push(box(0.08, 1.4, 0.08, "metalDark", { x, y: 0.1, z }));
  for (let z = -hd; z <= hd + 0.01; z += 1.5) for (const x of [-hw, hw]) fence.push(box(0.08, 1.4, 0.08, "metalDark", { x, y: 0.1, z }));
  for (const y of [0.5, 1.2]) {
    for (const z of [-hd, hd]) fence.push(box(layout.width, 0.05, 0.05, "metal", { y, z }));
    for (const x of [-hw, hw]) fence.push(box(0.05, 0.05, layout.depth, "metal", { x, y }));
  }
  g.add(meshOf(mergeParts(fence), m, "substation-pad-fence"));
  const gantry = meshOf(buildGantryGeometry(Math.min(6, layout.width - 2)), m, "substation-gantry");
  gantry.position.set(0, 0.1, hd - 1);
  g.add(gantry);
  g.add(
    instancesFrom(
      buildTransformerGeometry(),
      m,
      Array.from({ length: layout.transformers }, (_, i) => ({ x: -((layout.transformers - 1) * TRANSFORMER_STEP) / 2 + i * TRANSFORMER_STEP, y: 0.1, z: -1.2 })),
      "transformers",
    ),
  );
  return g;
}
