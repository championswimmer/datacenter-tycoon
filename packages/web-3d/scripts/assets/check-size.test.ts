import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without types
import { DEFAULT_BUDGET_BYTES, checkAssetBudget } from "./check-size.mjs";

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "assets-check-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("asset size budget (#120)", () => {
  it("sums model and texture files recursively and ignores other files", () => {
    const d = tmp();
    mkdirSync(join(d, "models"));
    writeFileSync(join(d, "models/a.glb"), Buffer.alloc(1000));
    writeFileSync(join(d, "models/b.ktx2"), Buffer.alloc(500));
    writeFileSync(join(d, "readme.txt"), Buffer.alloc(9999));
    const r = checkAssetBudget(d, 2000);
    expect(r.total).toBe(1500);
    expect(r.files.map((f: { file: string }) => f.file)).toEqual([join("models", "a.glb"), join("models", "b.ktx2")]);
    expect(r.ok).toBe(true);
  });

  it("fails when over budget", () => {
    const d = tmp();
    writeFileSync(join(d, "big.glb"), Buffer.alloc(3000));
    expect(checkAssetBudget(d, 2000).ok).toBe(false);
  });

  it("treats a missing directory as empty", () => {
    expect(checkAssetBudget(join(tmp(), "nope")).total).toBe(0);
  });

  it("the shipped public/ directory is within the 8 MiB budget", () => {
    expect(DEFAULT_BUDGET_BYTES).toBe(8 * 1024 * 1024);
    const r = checkAssetBudget(resolve(process.cwd(), "public"));
    expect(r.ok).toBe(true);
  });
});
