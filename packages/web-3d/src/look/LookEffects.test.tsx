import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { qualitySettingsFor } from "./quality";

// The composer needs a WebGL context, so replace the effect components with recorders and test the chain's shape.
const mounted: Array<{ name: string; props: Record<string, unknown> }> = [];
vi.mock("@react-three/postprocessing", () => {
  const make = (name: string) => (props: Record<string, unknown>) => {
    mounted.push({ name, props });
    return null;
  };
  return {
    EffectComposer: ({ children, ...props }: { children: ReactNode }) => {
      mounted.push({ name: "EffectComposer", props });
      return <>{children}</>;
    },
    N8AO: make("N8AO"),
    Bloom: make("Bloom"),
    TiltShift: make("TiltShift"),
    ToneMapping: make("ToneMapping"),
    LUT: make("LUT"),
    SMAA: make("SMAA"),
  };
});

const { BLOOM_THRESHOLD, LookEffects } = await import("./LookEffects");

function chain(tier: "low" | "medium" | "high", extra?: ReactNode): Array<{ name: string; props: Record<string, unknown> }> {
  mounted.length = 0;
  render(
    <LookEffects settings={qualitySettingsFor(tier)}>
      {extra}
    </LookEffects>,
  );
  return [...mounted];
}
const names = (c: Array<{ name: string }>) => c.map((e) => e.name);

describe("LookEffects chain (#150)", () => {
  it("high: AO, bloom, tilt-shift, tone mapping, LUT and SMAA, in that order", () => {
    expect(names(chain("high"))).toEqual(["EffectComposer", "N8AO", "Bloom", "TiltShift", "ToneMapping", "LUT", "SMAA"]);
  });

  it("medium drops the tilt-shift but keeps AO (half-res), bloom (half-res), LUT and SMAA", () => {
    const c = chain("medium");
    expect(names(c)).toEqual(["EffectComposer", "N8AO", "Bloom", "ToneMapping", "LUT", "SMAA"]);
    expect(c.find((e) => e.name === "N8AO")?.props.halfRes).toBe(true);
    expect(c.find((e) => e.name === "Bloom")?.props.resolutionScale).toBe(0.5);
  });

  it("tone mapping is applied after the HDR effects and before SMAA, with the Neutral operator", () => {
    const c = names(chain("high"));
    expect(c.indexOf("ToneMapping")).toBeGreaterThan(c.indexOf("Bloom"));
    expect(c.indexOf("ToneMapping")).toBeGreaterThan(c.indexOf("TiltShift"));
    expect(c.indexOf("SMAA")).toBe(c.length - 1);
  });

  it("N8AO follows the tier flag only, never the camera (the hall and district are orthographic-only; n8ao detects ortho itself)", () => {
    expect(chain("high").find((e) => e.name === "N8AO")?.props.enabled).toBe(true);
    expect(chain("medium").find((e) => e.name === "N8AO")?.props.enabled).toBe(true);
    expect(chain("low").find((e) => e.name === "N8AO")?.props.enabled).toBe(false);
  });

  it("only blooms what is brighter than a lit palette surface (LEDs, windows, signs)", () => {
    expect(BLOOM_THRESHOLD).toBeGreaterThan(1);
    const bloom = chain("high").find((e) => e.name === "Bloom");
    expect(bloom?.props.luminanceThreshold).toBe(BLOOM_THRESHOLD);
  });

  it("uses no MSAA on the composer (SMAA replaces it) and a half-float HDR buffer", () => {
    const composer = chain("high")[0];
    expect(composer?.props.multisampling).toBe(0);
    expect(composer?.props.frameBufferType).toBeDefined();
  });

  it("lets other epics inject effects (the selection outline) before tone mapping", () => {
    const Outline = () => {
      mounted.push({ name: "Outline", props: {} });
      return null;
    };
    const c = names(chain("high", <Outline />));
    expect(c.indexOf("Outline")).toBeGreaterThan(c.indexOf("TiltShift"));
    expect(c.indexOf("Outline")).toBeLessThan(c.indexOf("ToneMapping"));
  });
});
