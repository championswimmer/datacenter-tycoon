import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Download budget guard (#157): everything statically reachable from `main.tsx` ships in the first download, so it must not
 * import three.js, R3F, drei or postprocessing at runtime. Those live behind `lazy(() => import("./scene/SceneCanvas"))`.
 * (`scripts/bundle-budgets.mjs` checks the built chunks; this catches it earlier, without a build.)
 */
const SRC = path.resolve(__dirname);
const HEAVY = /^(three|three\/.*|@react-three\/.*|postprocessing|n8ao)$/;

function resolveLocal(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec.replace(/\.js$/, ""));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function staticGraph(entry: string): { files: Set<string>; heavy: string[] } {
  const files = new Set<string>();
  const heavy: string[] = [];
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    const text = fs.readFileSync(file, "utf8");
    const re = /^\s*(?:import|export)\s+(type\s+)?[^;]*?\s+from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;
    for (const match of text.matchAll(re)) {
      if (match[1]) continue; // `import type` is erased
      const spec = (match[2] ?? match[3])!;
      if (HEAVY.test(spec)) heavy.push(`${path.relative(SRC, file)} imports ${spec}`);
      const local = resolveLocal(file, spec);
      if (local && !/\.test\.tsx?$/.test(local)) visit(local);
    }
  };
  visit(entry);
  return { files, heavy };
}

describe("entry chunk stays three.js-free", () => {
  const graph = staticGraph(path.join(SRC, "main.tsx"));

  it("reaches the HUD and the app shell statically", () => {
    const names = [...graph.files].map((f) => path.relative(SRC, f));
    expect(names).toContain("GameScreen.tsx");
    expect(names).toContain(path.join("hud", "Hud.tsx"));
    // The canvas is a dynamic import, so it is not part of the static graph.
    expect(names).not.toContain(path.join("scene", "SceneCanvas.tsx"));
  });

  it("has no runtime import of three, R3F, drei or postprocessing", () => {
    expect(graph.heavy).toEqual([]);
  });
});
