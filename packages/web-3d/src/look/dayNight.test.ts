import { describe, expect, it } from "vitest";
import {
  DayNightClock,
  GAME_DAYS_PER_COSMETIC_DAY,
  START_TIME_OF_DAY,
  gameDaysOf,
  seasonAt,
  seasonOf,
  skyAt,
  sunElevationDeg,
  timeOfDayAt,
} from "./dayNight";

describe("sun path", () => {
  it("peaks at noon, sits near the horizon at 6:00 / 18:00 and dips below it at night", () => {
    const noon = sunElevationDeg(0.5, 0);
    expect(noon).toBeGreaterThan(50);
    expect(Math.abs(sunElevationDeg(0.25, 0))).toBeLessThan(10);
    expect(sunElevationDeg(0, 0)).toBeLessThan(-8);
    expect(sunElevationDeg(0.3, 0)).toBeCloseTo(sunElevationDeg(0.7, 0), 6);
  });

  it("is higher in summer than in winter", () => {
    expect(sunElevationDeg(0.5, 1)).toBeGreaterThan(sunElevationDeg(0.5, -1) + 10);
    expect(seasonOf(6, 15)).toBeGreaterThan(0.9);
    expect(seasonOf(0, 1)).toBeCloseTo(-1, 5);
  });
});

describe("sky state", () => {
  it("always has a finite unit light direction pointing up", () => {
    for (let t = 0; t < 1; t += 0.05) {
      const { lightDirection } = skyAt(t, 0);
      expect(Math.hypot(...lightDirection)).toBeCloseTo(1, 5);
      expect(lightDirection[1]).toBeGreaterThan(0);
    }
  });

  it("is a warm bright day at mid-morning and a cool gentle night at midnight", () => {
    const day = skyAt(START_TIME_OF_DAY, 0);
    const night = skyAt(0, 0);
    expect(day.night).toBe(0);
    expect(day.lightIntensity).toBeGreaterThan(1.8);
    expect(night.night).toBe(1);
    // Moonlight: dim but not off, and bluer than the sun.
    expect(night.lightIntensity).toBeGreaterThan(0.4);
    expect(night.lightIntensity).toBeLessThan(day.lightIntensity * 0.75);
    expect(night.lightColor[2]).toBeGreaterThan(night.lightColor[0]);
    expect(day.lightColor[0]).toBeGreaterThanOrEqual(day.lightColor[2]);
  });

  it("never gets too dark: the night hemisphere keeps at least ~90% of the daylight fill and a soft moon key light", () => {
    const day = skyAt(0.5, 0);
    for (let t = 0; t < 1; t += 0.02) expect(skyAt(t, 0).hemisphereIntensity).toBeGreaterThan(day.hemisphereIntensity * 0.9);
    // Fill light plus moon at midnight is well above the old near-black level (hemisphere 1.05 + moon 1.0).
    const night = skyAt(0, 0);
    expect(night.hemisphereIntensity + night.lightIntensity).toBeGreaterThan(2.6);
    // The sky/ground tints that multiply albedo stay light enough not to crush dark rack paint.
    const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    expect(lum(night.hemisphereSky)).toBeGreaterThan(0.5);
    expect(lum(night.hemisphereGround)).toBeGreaterThan(0.4);
  });

  it("glow goes 0 → 1 smoothly across dusk, never jumping", () => {
    let previous = skyAt(0.4, 0).night;
    for (let t = 0.4; t <= 1; t += 0.005) {
      const n = skyAt(t, 0).night;
      expect(Math.abs(n - previous)).toBeLessThan(0.15);
      previous = n;
    }
  });

  it("wraps times of day outside 0..1", () => {
    expect(skyAt(1.25, 0).timeOfDay).toBeCloseTo(0.25, 6);
    expect(skyAt(-0.25, 0).timeOfDay).toBeCloseTo(0.75, 6);
  });
});

describe("game calendar → time of day", () => {
  it("starts mid-morning at tick 0 and is deterministic for a given date", () => {
    expect(timeOfDayAt(0, 0, 0)).toBeCloseTo(START_TIME_OF_DAY, 9);
    expect(timeOfDayAt(5, 12, 0.5)).toBe(timeOfDayAt(5, 12, 0.5));
  });

  it("advances one cosmetic day per GAME_DAYS_PER_COSMETIC_DAY game days (one tick is 30 days)", () => {
    expect(gameDaysOf(2, 3, 0.5)).toBeCloseTo(63.5, 9);
    // Four months = one full cycle.
    expect(timeOfDayAt(GAME_DAYS_PER_COSMETIC_DAY / 30, 0, 0)).toBeCloseTo(START_TIME_OF_DAY, 9);
    expect(timeOfDayAt(0, GAME_DAYS_PER_COSMETIC_DAY / 4, 0)).toBeCloseTo(START_TIME_OF_DAY + 0.25, 9);
  });

  it("moves smoothly with the intra-day fraction", () => {
    const a = timeOfDayAt(1, 4, 0.0);
    const b = timeOfDayAt(1, 4, 0.5);
    const c = timeOfDayAt(1, 5, 0.0);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it("derives the season from the calendar date (via tickToGameDate)", () => {
    expect(seasonAt(0, 0, 0)).toBeCloseTo(-1, 3); // 1 Jan
    expect(seasonAt(6, 0, 0)).toBeGreaterThan(0.95); // Jul
    expect(seasonAt(12, 0, 0)).toBeCloseTo(seasonAt(0, 0, 0), 6); // a year later
  });
});

describe("DayNightClock", () => {
  it("holds the last running fraction while paused (the store reports 0 when paused)", () => {
    const clock = new DayNightClock();
    const running = clock.sky(1, 2, 0.8, true);
    const paused = clock.sky(1, 2, 0, false);
    expect(paused.timeOfDay).toBeCloseTo(running.timeOfDay, 9);
    const resumed = clock.sky(1, 3, 0.1, true);
    expect(resumed.timeOfDay).not.toBeCloseTo(running.timeOfDay, 6);
  });
});
