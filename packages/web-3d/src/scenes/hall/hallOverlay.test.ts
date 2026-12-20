import { describe, expect, it } from "vitest";
import { HALL_OVERLAY_MODES, OVERLAY_MIX, overlayLegend, overlayRampColor, overlayValueOf, rackOverlayAttributes } from "./hallOverlay";

const values = { power: 0.2, thermal: 0.5, network: 0.9, health: 0 };

describe("hall overlay mapping (#139)", () => {
  it("reads the matching RenderModel value per mode", () => {
    expect(overlayValueOf("power", values)).toBe(0.2);
    expect(overlayValueOf("thermal", values)).toBe(0.5);
    expect(overlayValueOf("network", values)).toBe(0.9);
    expect(overlayValueOf("health", values)).toBe(0);
    expect(overlayValueOf("none", values)).toBeUndefined();
    expect(overlayValueOf("power", undefined)).toBeUndefined();
  });

  it("maps values onto a ramp that clamps and is monotonic in hue endpoints", () => {
    for (const mode of ["power", "thermal", "network", "health"] as const) {
      expect(overlayRampColor(mode, -5).getHex()).toBe(overlayRampColor(mode, 0).getHex());
      expect(overlayRampColor(mode, 5).getHex()).toBe(overlayRampColor(mode, 1).getHex());
      expect(overlayRampColor(mode, 0).getHex()).not.toBe(overlayRampColor(mode, 1).getHex());
      expect(overlayRampColor(mode, Number.NaN).getHex()).toBe(overlayRampColor(mode, 0).getHex());
    }
    // health: low is red, high is green
    expect(overlayRampColor("health", 0).r).toBeGreaterThan(overlayRampColor("health", 0).g);
    expect(overlayRampColor("health", 1).g).toBeGreaterThan(overlayRampColor("health", 1).r);
  });

  it("writes mix 0 for none (and for racks without values) and OVERLAY_MIX otherwise", () => {
    expect(rackOverlayAttributes("none", values).overlayMix).toEqual([0]);
    expect(rackOverlayAttributes("power", undefined).overlayMix).toEqual([0]);
    expect(rackOverlayAttributes("power", values).overlayMix).toEqual([OVERLAY_MIX]);
  });

  it("has a legend for every mode", () => {
    for (const mode of HALL_OVERLAY_MODES) {
      const legend = overlayLegend(mode);
      expect(legend.label.length).toBeGreaterThan(0);
      expect(legend.stops.length).toBe(mode === "none" ? 0 : 3);
    }
  });
});
