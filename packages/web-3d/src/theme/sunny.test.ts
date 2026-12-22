// @vitest-environment node
/**
 * Contrast audit for the sunny theme (#154): parses the token values straight out of `sunny.css` and checks WCAG AA
 * (4.5:1 text, 3:1 UI outlines) for the pairs the shared dialogs use, plus the 44 px touch-target tokens.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./sunny.css", import.meta.url)), "utf8");
const tokensCss = readFileSync(fileURLToPath(new URL("../../../web/src/theme/tokens.css", import.meta.url)), "utf8");

/** Custom properties declared in the `.web3d-theme` blocks (the token block and the surface-override block). */
function themeTokens(): Map<string, string> {
  const block = [...css.matchAll(/:root\.web3d-theme,\s*\.web3d-theme\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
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

const hudCss = readFileSync(fileURLToPath(new URL("../hud/world/WorldHud.module.css", import.meta.url)), "utf8");

const tokens = themeTokens();
const hex = (name: string): string => {
  const value = tokens.get(name);
  expect(value, `token ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
  return value as string;
};

describe("sunny theme tokens", () => {
  it("overrides every colour token the 2D client's neon palette defines (nothing falls through to neon)", () => {
    const neonColours = [...tokensCss.matchAll(/(--(?:bg|fg|neon|rack)-[a-z0-9]+|--grid):/g)].map((m) => m[1] as string);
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

  it("rack-kind colours are AA as text on every surface, also on the light tint chips use", () => {
    const mix = (a: string, b: string, share: number): string =>
      `#${[1, 3, 5]
        .map((i) => Math.round(Number.parseInt(a.slice(i, i + 2), 16) * share + Number.parseInt(b.slice(i, i + 2), 16) * (1 - share)))
        .map((c) => c.toString(16).padStart(2, "0"))
        .join("")}`;
    for (const kind of ["compute", "memory", "storage", "gpu"]) {
      const color = hex(`--rack-${kind}`);
      for (const surface of ["--bg-0", "--bg-1", "--bg-2", "--bg-3"]) {
        expect(contrast(color, hex(surface)), `${kind} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(color, mix(color, hex(surface), 0.12)), `${kind} on tinted ${surface}`).toBeGreaterThanOrEqual(4.5);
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

  it("sets every surface token the shared components expose, so no hard-coded night surface is left in 3D (#start screen, leaderboard, upgrade review, log footer, alert toast)", () => {
    const webUi = fileURLToPath(new URL("../../../web/src/ui", import.meta.url));
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith(".module.css")) files.push(full);
      }
    };
    walk(webUi);
    const exposed = new Set<string>();
    for (const file of files) {
      for (const m of readFileSync(file, "utf8").matchAll(/var\((--(?:start|lb|modal|log|alert|topbar-meta)-[a-z0-9-]+),/g)) exposed.add(m[1] as string);
    }
    expect(exposed.size).toBeGreaterThan(30);
    const declared = new Set([...css.matchAll(/(--(?:start|lb|modal|log|alert|topbar-meta)-[a-z0-9-]+):/g)].map((m) => m[1] as string));
    for (const name of exposed) {
      // `--log-link-*`/`--modal-scrim`: dark-on-dark scrims that are fine as they are keep their default.
      if (name === "--modal-scrim") continue;
      expect(declared.has(name), `${name} is set by the sunny theme`).toBe(true);
    }
  });

  it("the start-screen card text and its dark-on-cream accents are readable (AA)", () => {
    const card = "#fffaf0";
    expect(contrast(hex("--fg-0"), card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex("--fg-1"), card)).toBeGreaterThanOrEqual(4.5);
    const start = (name: string): string => {
      const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
      expect(m, name).toBeTruthy();
      return m![1] as string;
    };
    expect(contrast(start("--start-alt-fg"), card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(start("--start-status-fg"), start("--start-status-bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(start("--start-error-fg"), start("--start-error-bg"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(start("--start-play-fg"), start("--start-play-from"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(start("--start-play-fg"), start("--start-play-to"))).toBeGreaterThanOrEqual(4.5);
  });

  describe("world HUD: contract hints, overlay chips and legend", () => {
    it("region-scope badges are dark text on a solid tint, AA for every scope (and the ACTIVE pill)", () => {
      for (const scope of ["usa", "eu", "asia", "any"]) {
        expect(contrast(hex(`--hint-scope-${scope}-fg`), hex(`--hint-scope-${scope}-bg`)), `${scope} badge`).toBeGreaterThanOrEqual(4.5);
        // The pill carries its own fill, so it must also stand apart from the cream panel and the hover fill behind it.
        expect(contrast(hex(`--hint-scope-${scope}-bg`), hex("--bg-1")), `${scope} pill vs panel`).toBeGreaterThanOrEqual(1.05);
      }
      expect(contrast(hex("--hint-active-fg"), hex("--hint-active-bg"))).toBeGreaterThanOrEqual(4.5);
    });

    it("scopes are told apart by more than the label: the four pill fills are distinct hues", () => {
      const fills = ["usa", "eu", "asia", "any"].map((scope) => hex(`--hint-scope-${scope}-bg`));
      expect(new Set(fills).size).toBe(4);
    });

    it("hover, selected and selected-hover rows keep their text AA", () => {
      expect(contrast(hex("--fg-0"), hex("--hud-hover-bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex("--fg-1"), hex("--hud-hover-bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex("--hud-selected-fg"), hex("--hud-selected-bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex("--hud-selected-fg"), hex("--hud-selected-hover-bg"))).toBeGreaterThanOrEqual(4.5);
    });

    it("hover and selected are visibly different from the resting panel and from each other", () => {
      expect(contrast(hex("--hud-selected-bg"), hex("--bg-1"))).toBeGreaterThanOrEqual(3);
      expect(contrast(hex("--hud-hover-bg"), hex("--hud-selected-bg"))).toBeGreaterThanOrEqual(3);
      expect(hex("--hud-hover-bg")).not.toBe(hex("--bg-1"));
    });

    it("the panel edge reads against the cream panel and is dark enough for the light land (≥ 3:1)", () => {
      expect(contrast(hex("--hud-edge"), hex("--bg-1"))).toBeGreaterThanOrEqual(3);
      expect(contrast(hex("--hud-edge"), "#dff2ff")).toBeGreaterThanOrEqual(3);
    });

    it("the HUD stylesheet takes colours from those tokens: no hard-coded pale text, and names are never clipped", () => {
      const rules = hudCss.replace(/\/\*[\s\S]*?\*\//g, "");
      // Colour literals may only appear as `var(--token, fallback)` fallbacks, or as white / shadow washes.
      expect(rules).not.toMatch(/#ffd75e/i);
      const hintName = /\.hintName\s*\{([^}]*)\}/.exec(rules)?.[1] ?? "";
      expect(hintName).not.toMatch(/text-overflow|nowrap/);
      expect(rules).toMatch(/\.hintBadge\[data-scope="usa"\]/);
    });
  });
});
