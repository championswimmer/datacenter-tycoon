/**
 * Day / night cycle maths (#152). Pure functions — no three.js — so the whole sky is unit-tested without a GPU.
 *
 * ## What a "day" means here
 * The sim runs 1 tick = 1 month = {@link DAYS_PER_MONTH} daily subticks, and at 1× a month passes in 10 s, i.e. a *game*
 * day lasts ~0.33 s: far too fast for a visible sun. So the sun follows a **cosmetic day** of
 * {@link GAME_DAYS_PER_COSMETIC_DAY} game days (four months: 40 s at 1×, ~13 s at 3×). It is derived from
 * `tickToGameDate`'s monotonic day count (`tick × 30 + subtick + tickFraction`), so it scales with the game speed,
 * freezes while paused (the fraction is held by `DayNightClock`) and a loaded save always shows the same sky for the
 * same date. The calendar month also sets the **season**: a higher sun in summer, a lower one in winter.
 */
import { DAYS_PER_TICK } from "@datacenter-tycoon/game-logic";
import { tickToGameDate } from "@datacenter-tycoon/web/store/gameTime";

export const DAYS_PER_MONTH = DAYS_PER_TICK;
/** One cosmetic sunrise-to-sunrise cycle spans this many game days (four months). */
export const GAME_DAYS_PER_COSMETIC_DAY = 120;
/** Time of day at tick 0 / subtick 0: mid-morning, sun well up (the cover-art look on first load). */
export const START_TIME_OF_DAY = 0.4;
/** Fixed time of day used when the cycle is off or frozen by reduced motion: late morning, warm key light. */
export const FROZEN_TIME_OF_DAY = 0.43;

export type Rgb = readonly [number, number, number];

export interface SkyState {
  /** 0..1, 0.5 = solar noon. */
  timeOfDay: number;
  /** Sun elevation above the horizon in degrees (negative at night). */
  sunElevationDeg: number;
  /** Unit vector from the scene toward whatever casts the key light (the sun by day, the moon by night). */
  lightDirection: readonly [number, number, number];
  lightColor: Rgb;
  /** Directional light intensity (three units, ≈ π gives a white surface facing the sun value 1). */
  lightIntensity: number;
  hemisphereSky: Rgb;
  hemisphereGround: Rgb;
  hemisphereIntensity: number;
  background: Rgb;
  /** Fake-glass reflection gradient. */
  glassSky: Rgb;
  glassHorizon: Rgb;
  /** 0 by day … 1 deep night: windows, LEDs and lamps glow with this. */
  night: number;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/** `#rrggbb` → sRGB 0..1 triplet (callers convert with `Color.setRGB(..., SRGBColorSpace)`). */
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const C = {
  sunNoon: hexToRgb("#fff8ec"),
  sunLow: hexToRgb("#ffb878"),
  moon: hexToRgb("#b9c9ff"),
  skyDay: hexToRgb("#a5d8ff"),
  skyDusk: hexToRgb("#ffb59a"),
  skyNight: hexToRgb("#8399e6"),
  groundDay: hexToRgb("#a9d67f"),
  groundDusk: hexToRgb("#a58a6a"),
  groundNight: hexToRgb("#5f78a8"),
  bgDay: hexToRgb("#8ccbff"),
  bgDusk: hexToRgb("#ffa77f"),
  bgNight: hexToRgb("#3a52a0"),
  glassSkyDay: hexToRgb("#5fb4ff"),
  glassSkyNight: hexToRgb("#4a5fae"),
  glassHorizonDay: hexToRgb("#e8f5ff"),
  glassHorizonDusk: hexToRgb("#ffd2b0"),
  glassHorizonNight: hexToRgb("#7488c4"),
};

/** Noon azimuth of the sun in world space (radians, measured in the XZ plane from +X toward +Z). */
const NOON_AZIMUTH = Math.atan2(0.9, -0.42);
/** Peak elevation at the equinox, and how much the seasons add or remove. */
const MAX_ELEVATION_DEG = 56;
const SEASON_SWING_DEG = 9;
const HORIZON_DIP_DEG = 8;

/** Season in −1 (midwinter, Jan) … +1 (midsummer, Jul) from a month index (0-based) and day fraction. */
export function seasonOf(month: number, dayOfMonth: number): number {
  const yearFraction = (month + (dayOfMonth - 1) / DAYS_PER_MONTH) / 12;
  return -Math.cos(2 * Math.PI * yearFraction);
}

/** Sun elevation (deg) for a time of day and season. Crosses 0° at ≈ 06:00 / 18:00 and dips below it at night. */
export function sunElevationDeg(timeOfDay: number, season: number): number {
  const peak = MAX_ELEVATION_DEG + SEASON_SWING_DEG * season;
  const hourAngle = (timeOfDay - 0.5) * 2 * Math.PI;
  return (peak + HORIZON_DIP_DEG) * Math.cos(hourAngle) - HORIZON_DIP_DEG;
}

/** The sky at a time of day (0..1) and season (−1..1). */
export function skyAt(timeOfDay: number, season = 0): SkyState {
  const t = ((timeOfDay % 1) + 1) % 1;
  const elevation = sunElevationDeg(t, season);
  const elevationRad = (elevation * Math.PI) / 180;
  const hourAngle = (t - 0.5) * 2 * Math.PI;
  // The sun sweeps ±90° of azimuth around the noon azimuth between sunrise and sunset.
  const azimuth = NOON_AZIMUTH + hourAngle * 0.5;
  const sunDir: [number, number, number] = [
    Math.cos(azimuth) * Math.cos(elevationRad),
    Math.sin(elevationRad),
    Math.sin(azimuth) * Math.cos(elevationRad),
  ];

  const day = smoothstep(-6, 18, elevation);
  const warmth = 1 - smoothstep(8, 38, elevation);
  const dusk = smoothstep(-8, 4, elevation) * (1 - smoothstep(10, 30, elevation));
  const night = 1 - smoothstep(-14, 8, elevation);

  // By day the key light is the sun; once it is below the horizon the (dim, cool) moon takes over from the opposite side.
  const useSun = elevation > 0;
  const moonY = Math.max(0.35, -sunDir[1]);
  const moonHorizontal = Math.hypot(sunDir[0], sunDir[2]) || 1;
  const moonScale = Math.sqrt(Math.max(0, 1 - moonY * moonY)) / moonHorizontal;
  const lightDirection: [number, number, number] = useSun
    ? sunDir
    : [-sunDir[0] * moonScale, moonY, -sunDir[2] * moonScale];
  const sunColor = mixRgb(C.sunNoon, C.sunLow, warmth);
  const sunStrength = 2.45 * day;
  const moonStrength = 1.5 * smoothstep(0, -8, elevation);
  const lightColor = useSun ? sunColor : C.moon;
  const lightIntensity = useSun ? sunStrength : moonStrength;

  let skyTint = mixRgb(C.skyNight, C.skyDay, day);
  skyTint = mixRgb(skyTint, C.skyDusk, dusk * 0.7);
  let ground = mixRgb(C.groundNight, C.groundDay, day);
  ground = mixRgb(ground, C.groundDusk, dusk * 0.5);
  let background = mixRgb(C.bgNight, C.bgDay, day);
  background = mixRgb(background, C.bgDusk, dusk * 0.8);
  const glassHorizon = mixRgb(mixRgb(C.glassHorizonNight, C.glassHorizonDay, day), C.glassHorizonDusk, dusk * 0.7);

  return {
    timeOfDay: t,
    sunElevationDeg: elevation,
    lightDirection,
    lightColor,
    lightIntensity,
    hemisphereSky: skyTint,
    hemisphereGround: ground,
    // Nights are a gentle, readable blue hour (not black): the cool hemisphere fill is as strong as by day, and the moon is a soft key light.
    hemisphereIntensity: mix(1.35, 1.45, day),
    background,
    glassSky: mixRgb(C.glassSkyNight, C.glassSkyDay, day),
    glassHorizon,
    night,
  };
}

// ── game calendar → time of day ───────────────────────────────────────────────────────────────────────────────────

/** Monotonic game-day count (fractional) for a sim time. */
export function gameDaysOf(tick: number, subtick: number, fraction: number): number {
  return tick * DAYS_PER_MONTH + subtick + Math.min(Math.max(fraction, 0), 0.999999);
}

/** Cosmetic time of day (0..1) for a sim time. */
export function timeOfDayAt(tick: number, subtick: number, fraction: number): number {
  const cycles = gameDaysOf(tick, subtick, fraction) / GAME_DAYS_PER_COSMETIC_DAY;
  return (START_TIME_OF_DAY + cycles) % 1;
}

/** Season of the calendar date a sim time falls on (uses the shared `tickToGameDate`, the only tick→calendar mapping). */
export function seasonAt(tick: number, subtick: number, fraction: number): number {
  const date = tickToGameDate(tick, subtick, fraction);
  return seasonOf(date.month, date.day);
}

/**
 * Holds the day fraction while paused. `tickFractionStore` reports 0 when the game is paused, which would snap the sun
 * back by up to a game day; the clock remembers the last running fraction instead (like the animation clock does).
 */
export class DayNightClock {
  private held = 0;

  /** Returns the sky for the current sim time. `running` is false while paused. */
  sky(tick: number, subtick: number, fraction: number, running: boolean): SkyState {
    if (running) this.held = fraction;
    return skyAt(timeOfDayAt(tick, subtick, this.held), seasonAt(tick, subtick, this.held));
  }
}

// ── per-scene lighting ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Which light a scene is lit by. Only the region (district) view follows the sun: the whole world is never day or night
 * at once, so the world map stays in one fixed daylight, and the datacenter hall is indoors under constant ceiling lights.
 */
export type LightingEnvironment = "world" | "district" | "hall";

/** Mild season (spring/autumn) used by every fixed sky. */
export const FIXED_SEASON = seasonOf(3, 1);

/** World map: a fixed noon. Bright, short shadows, nothing tied to the game clock. */
export const WORLD_SKY: SkyState = skyAt(0.5, FIXED_SEASON);

/**
 * Datacenter hall: constant indoor lighting. A neutral cool-white key light from almost straight overhead (ceiling
 * fixtures: short shadows under the racks), an even neutral fill and no night: LEDs keep their daytime strength.
 */
export const INDOOR_SKY: SkyState = (() => {
  const d: [number, number, number] = [0.18, 1, 0.24];
  const len = Math.hypot(d[0], d[1], d[2]);
  const lightDirection: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
  return {
    timeOfDay: 0.5,
    sunElevationDeg: (Math.asin(lightDirection[1]) * 180) / Math.PI,
    lightDirection,
    lightColor: hexToRgb("#f4f8ff"),
    lightIntensity: 2.1,
    hemisphereSky: hexToRgb("#eef3fb"),
    hemisphereGround: hexToRgb("#b8c2cc"),
    hemisphereIntensity: 1.5,
    background: hexToRgb("#c9d7e6"),
    glassSky: hexToRgb("#8fb6d9"),
    glassHorizon: hexToRgb("#e6eef6"),
    night: 0,
  };
})();
