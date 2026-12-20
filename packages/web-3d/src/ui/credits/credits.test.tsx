import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CreditsPanel } from "./CreditsPanel";
import { attributionCredits, credits, requiresAttribution, validateCredits, type CreditsData } from "./credits";

const withKit = (license: string): CreditsData => ({
  ...credits,
  thirdParty: [
    { id: "kit", name: "Some Kit", author: "Jane Modeller", license, licenseUrl: "https://example.org/license", source: "https://example.org/kit", usedFor: "trees" },
  ],
});

describe("credits data (#122)", () => {
  it("ships without third-party kits and validates cleanly", () => {
    expect(credits.thirdParty).toEqual([]);
    expect(validateCredits()).toEqual([]);
    expect(credits.generated.length).toBeGreaterThan(0);
  });

  it("detects attribution licences but not CC0", () => {
    expect(requiresAttribution("CC-BY 4.0")).toBe(true);
    expect(requiresAttribution("CC BY-SA 4.0")).toBe(true);
    expect(requiresAttribution("CC0 1.0")).toBe(false);
    expect(requiresAttribution("MIT")).toBe(false);
  });

  it("flags incomplete entries", () => {
    const bad: CreditsData = { ...credits, thirdParty: [{ id: "x", name: "X", author: "", license: "CC-BY 4.0", source: "" }] };
    expect(validateCredits(bad)).toEqual(["x: missing author", "x: missing source", "x: CC-BY entries need a licenseUrl"]);
  });

  it("assets/LICENSES.md is in sync with assets/credits.json", () => {
    // vitest runs with the package directory as cwd
    const script = resolve(process.cwd(), "scripts/assets/generate-licenses.mjs");
    expect(() => execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("CreditsPanel", () => {
  it("lists the in-house assets and says no kits are used", () => {
    render(<CreditsPanel />);
    expect(screen.getByRole("heading", { name: "Credits" })).toBeTruthy();
    expect(screen.getByText(/Procedural low-poly models/)).toBeTruthy();
    expect(screen.queryByTestId("third-party-credits")).toBeNull();
    expect(screen.getByText(/no third-party model kits/)).toBeTruthy();
  });

  it("credits every CC-BY asset with author and licence link", () => {
    const data = withKit("CC-BY 4.0");
    expect(attributionCredits(data)).toHaveLength(1);
    render(<CreditsPanel data={data} />);
    expect(screen.getByText("Some Kit")).toBeTruthy();
    expect(screen.getByText(/Jane Modeller/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "CC-BY 4.0" }).getAttribute("href")).toBe("https://example.org/license");
    expect(screen.getByText("attribution")).toBeTruthy();
  });

  it("renders a close button when onClose is provided", () => {
    let closed = 0;
    render(<CreditsPanel onClose={() => (closed += 1)} />);
    screen.getByRole("button", { name: "Close credits" }).click();
    expect(closed).toBe(1);
  });
});
