// @vitest-environment node
/**
 * Contrast audit for the sunny theme (#154): parses the token values straight out of `sunny.css` and checks WCAG AA
 * (4.5:1 text, 3:1 UI outlines) for the pairs the shared dialogs use, plus the 44 px touch-target tokens.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./sunny.css", import.meta.url)), "utf8");
const tokensCss = readFileSync(fileURLToPath(new URL("../../../web/src/theme/tokens.css", import.meta.url)), "utf8");

/** Custom properties declared in the first `.web3d-theme` block. */
function themeTokens(): Map<string, string> {
  const block = /:root\.web3d-theme,\s*\.web3d-theme\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  return new Map([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/gi)].map((m) => [m[1] as string, (m[2] as string).trim()]));
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const tokens = themeTokens();
const hex = (name: string): string => {
  const value = tokens.get(name);
  expect(value, `token ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
  return value as string;
};

describe("sunny theme tokens", () => {
  it("overrides every colour token the 2D client's neon palette defines (nothing falls through to neon)", () => {
    const neonColours = [...tokensCss.matchAll(/(--(?:bg|fg|neon)-[a-z0-9]+|--grid):/g)].map((m) => m[1] as string);
    expect(neonColours.length).toBeGreaterThan(10);
    for (const name of neonColours) expect(tokens.has(name), `${name} is overridden`).toBe(true);
    for (const name of ["--glow-cyan", "--glow-magenta", "--glow-amber", "--glow-lime", "--glow-red", "--shadow-panel", "--shadow-float"]) {
      expect(tokens.has(name), name).toBe(true);
    }
  });

  it("body text and secondary text meet AA (4.5:1) on every surface", () => {
    for (const surface of ["--bg-0", "--bg-1", "--bg-2", "--bg-3"]) {
      for (const text of ["--fg-0", "--fg-1", "--fg-2"]) {
        expect(contrast(hex(text), hex(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("accent colours used as text meet AA on panels and modals", () => {
    for (const surface of ["--bg-1", "--bg-2", "--bg-0", "--bg-3"]) {
      for (const accent of ["--neon-cyan", "--neon-magenta", "--neon-amber", "--neon-lime", "--neon-red", "--neon-purple", "--neon-blue"]) {
        expect(contrast(hex(accent), hex(surface)), `${accent} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("borders and outlines are distinguishable (≥ 3:1) from the panel surface", () => {
    expect(contrast(hex("--grid"), hex("--bg-1"))).toBeGreaterThanOrEqual(3);
    expect(contrast(hex("--grid"), hex("--bg-2"))).toBeGreaterThanOrEqual(3);
  });

  it("is a light theme: dark text on light surfaces", () => {
    expect(luminance(hex("--bg-1"))).toBeGreaterThan(0.8);
    expect(luminance(hex("--fg-0"))).toBeLessThan(0.1);
  });

  it("keeps 44 px touch targets (48 px comfortable) and rounder radii than the neon theme", () => {
    expect(tokens.get("--touch-target-min")).toBe("44px");
    expect(tokens.get("--touch-target-comfortable")).toBe("48px");
    expect(Number.parseInt(tokens.get("--radius-md") ?? "0", 10)).toBeGreaterThanOrEqual(10);
  });

  it("uses a chunky rounded display face and a rounded body face, both self-hosted OFL families", () => {
    expect(tokens.get("--font-display")).toContain("Fredoka");
    expect(tokens.get("--font-mono")).toContain("Nunito");
  });

  it("is scoped to `.web3d-theme` (the 2D client never loads it) and never touches :root without the class", () => {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...withoutComments.matchAll(/([^{}]+)\{/g)].map((m) => (m[1] as string).trim()).filter((s) => !s.startsWith("@"));
    expect(selectors.length).toBeGreaterThan(3);
    for (const selector of selectors) {
      for (const part of selector.split(",")) expect(part.trim(), selector).toMatch(/web3d-theme/);
    }
  });
});
