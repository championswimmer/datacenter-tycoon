import { describe, expect, it } from "vitest";
import {
  EXIT_COOLDOWN_MS,
  EXIT_HOLD_MS,
  EXIT_IDLE_RESET_MS,
  EXIT_THRESHOLD,
  ZoomOutExitDetector,
} from "./zoomOutExit.js";
import { wheelZoomFactor } from "./desktopControls.js";

/** Log-zoom overshoot of a wheel event, the way the engine measures it. */
const wheel = (deltaY: number, ctrl = false) => -Math.log(wheelZoomFactor(deltaY, 0, ctrl));

describe("ZoomOutExitDetector", () => {
  it("a single wheel event, however large, never exits", () => {
    const d = new ZoomOutExitDetector();
    expect(wheel(100000)).toBeLessThan(EXIT_THRESHOLD);
    expect(d.overshoot(wheel(100000), 0)).toBe(false);
    expect(d.poll(EXIT_HOLD_MS * 4)).toBe(false);
  });

  it("needs the accumulated threshold AND the hold time", () => {
    const d = new ZoomOutExitDetector();
    // Plenty of overshoot in a flick shorter than the hold: no exit yet…
    expect(d.overshoot(0.6, 0)).toBe(false);
    expect(d.overshoot(0.6, 50)).toBe(false);
    // …it fires once the hold has elapsed (on the next event or poll).
    expect(d.poll(EXIT_HOLD_MS - 1)).toBe(false);
    expect(d.poll(EXIT_HOLD_MS)).toBe(true);
  });

  it("does not fire on time alone", () => {
    const d = new ZoomOutExitDetector();
    for (let t = 0; t <= 400; t += 100) expect(d.overshoot(0.05, t)).toBe(false);
    expect(d.poll(450)).toBe(false);
  });

  it("fires from a sustained run of ordinary wheel notches", () => {
    const d = new ZoomOutExitDetector();
    let fired = false;
    let ticks = 0;
    for (let t = 0; t < 2000 && !fired; t += 60) {
      fired = d.overshoot(wheel(100), t);
      ticks += 1;
    }
    expect(fired).toBe(true);
    expect(ticks).toBeGreaterThan(5); // deliberate: more than a handful of notches
  });

  it("forgets the streak after an idle gap", () => {
    const d = new ZoomOutExitDetector();
    d.overshoot(EXIT_THRESHOLD * 0.9, 0);
    const later = EXIT_IDLE_RESET_MS + 10;
    expect(d.progress(later)).toBe(0);
    expect(d.overshoot(0.3, later)).toBe(false);
    expect(d.poll(later + EXIT_HOLD_MS + 10)).toBe(false); // idle again after one small event
  });

  it("reset (zoom in / left the furthest zoom) clears the streak", () => {
    const d = new ZoomOutExitDetector();
    d.overshoot(EXIT_THRESHOLD, 0);
    d.reset();
    expect(d.poll(EXIT_HOLD_MS + 1)).toBe(false);
    expect(d.progress(0)).toBe(0);
  });

  it("locks out after firing and after lock(), so arriving in a scene never bounces", () => {
    const d = new ZoomOutExitDetector();
    d.overshoot(EXIT_THRESHOLD, 0);
    expect(d.poll(EXIT_HOLD_MS)).toBe(true);
    const t = EXIT_HOLD_MS + 10;
    expect(d.overshoot(5, t)).toBe(false);
    expect(d.poll(t + EXIT_HOLD_MS + 10)).toBe(false);

    const e = new ZoomOutExitDetector();
    e.lock(1000);
    expect(e.overshoot(5, 1100)).toBe(false);
    expect(e.poll(1100 + EXIT_HOLD_MS)).toBe(false);
    // After the cooldown a fresh deliberate streak works again.
    const start = 1000 + EXIT_COOLDOWN_MS + 1;
    expect(e.overshoot(EXIT_THRESHOLD, start)).toBe(false);
    expect(e.poll(start + EXIT_HOLD_MS)).toBe(true);
  });

  it("reports progress towards the threshold for a hint", () => {
    const d = new ZoomOutExitDetector();
    expect(d.progress(0)).toBe(0);
    d.overshoot(EXIT_THRESHOLD / 2, 0);
    expect(d.progress(10)).toBeCloseTo(0.5, 6);
    expect(d.isActive(10)).toBe(true);
    d.overshoot(EXIT_THRESHOLD, 20);
    expect(d.progress(30)).toBe(1);
  });

  it("ignores non-positive overshoot", () => {
    const d = new ZoomOutExitDetector();
    expect(d.overshoot(0, 0)).toBe(false);
    expect(d.overshoot(-1, 1)).toBe(false);
    expect(d.isActive(2)).toBe(false);
  });
});
