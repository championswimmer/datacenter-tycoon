/**
 * Look controller: the imperative heart of the look epic. One per canvas. Each rendered frame it
 *
 * 1. picks the sky for the scene on screen: the world map is a fixed daylight (`WORLD_SKY`), the datacenter hall is indoor
 *    lighting (`INDOOR_SKY`), and only the region (district) view follows the game clock (`DayNightClock`) — or a fixed
 *    pleasant morning there when the cycle is off or reduced motion is requested,
 * 2. applies it to the lighting rig (sun, hemisphere, background, glass tint) and to the night-glow level,
 * 3. fits the sun's shadow frustum to the camera.
 *
 * It owns no React state and no GPU resources other than the single shadow map; `LookRig.tsx` is its thin R3F wrapper.
 */
import type { Camera, Scene } from "three";
import {
  DayNightClock,
  FIXED_SEASON,
  FROZEN_TIME_OF_DAY,
  INDOOR_SKY,
  WORLD_SKY,
  skyAt,
  type LightingEnvironment,
  type SkyState,
} from "./dayNight";
import { LightingRig } from "./lighting";
import { applyNightGlow } from "./nightGlow";
import type { QualitySettings } from "./quality";

export interface SimClock {
  tick: number;
  subtick: number;
  /** False while paused. */
  running: boolean;
}

export interface LookControllerOptions {
  /** Injectable sink for the glow level (tests run without materials). */
  applyGlow?: (level: number) => void;
}

/** The sky used when the cycle is off: late-morning sun, mild season (spring/autumn). */
export const FROZEN_SKY: SkyState = skyAt(FROZEN_TIME_OF_DAY, FIXED_SEASON);

export class LookController {
  readonly rig: LightingRig;
  private readonly clock = new DayNightClock();
  private readonly applyGlow: (level: number) => void;
  private dayNight = true;
  private reducedMotion = false;
  private sky: SkyState = FROZEN_SKY;
  private fixedSky: SkyState | undefined;
  /** Until a scene is known, light like the district (the old behaviour) so nothing flashes. */
  private environment: LightingEnvironment = "district";

  constructor(options: LookControllerOptions = {}, shadowMapSize = 2048) {
    this.rig = new LightingRig(shadowMapSize);
    this.applyGlow = options.applyGlow ?? ((level) => void applyNightGlow(level));
  }

  attach(scene: Scene): void {
    this.rig.attach(scene);
    this.apply(this.sky);
  }

  setQuality(settings: QualitySettings): void {
    this.rig.setShadowMapSize(settings.shadowMapSize);
  }

  /** `dayNight` is the user's switch; `reducedMotion` freezes the cycle even when it is on (#160). */
  setCycle(dayNight: boolean, reducedMotion: boolean): void {
    this.dayNight = dayNight;
    this.reducedMotion = reducedMotion;
    if (!this.animated) this.apply(this.staticSky());
  }

  /** The scene on screen. Only the district follows the sun; the world and the hall have fixed lighting. */
  setEnvironment(environment: LightingEnvironment): void {
    if (environment === this.environment) return;
    this.environment = environment;
    if (!this.animated) this.apply(this.staticSky());
  }

  get currentEnvironment(): LightingEnvironment {
    return this.environment;
  }

  /**
   * Pins the district's sky to a time of day (0..1, 0.5 = noon), ignoring the game clock. For QA, screenshots and visual
   * regression (`?tod=0.5`); `undefined` returns to normal behaviour. The world and hall lighting never change.
   */
  setFixedTimeOfDay(timeOfDay: number | undefined): void {
    this.fixedSky = timeOfDay === undefined ? undefined : skyAt(timeOfDay, FIXED_SEASON);
    this.apply(this.animated ? this.sky : this.staticSky());
  }

  /** True when the sun moves with the game clock (district only). */
  get animated(): boolean {
    return this.environment === "district" && this.dayNight && !this.reducedMotion && this.fixedSky === undefined;
  }

  /** The sky when nothing animates: fixed per scene. */
  private staticSky(): SkyState {
    if (this.environment === "world") return WORLD_SKY;
    if (this.environment === "hall") return INDOOR_SKY;
    return this.fixedSky ?? FROZEN_SKY;
  }

  get currentSky(): SkyState {
    return this.sky;
  }

  /** Call once per rendered frame, after the camera has moved. */
  update(camera: Camera, aspect: number, sim: SimClock, tickFraction: number): void {
    const sky = this.animated ? this.clock.sky(sim.tick, sim.subtick, tickFraction, sim.running) : this.staticSky();
    if (sky !== this.sky) this.apply(sky);
    this.rig.fit(camera, aspect);
  }

  private apply(sky: SkyState): void {
    this.sky = sky;
    this.rig.applySky(sky);
    this.applyGlow(sky.night);
  }

  dispose(): void {
    this.applyGlow(0);
    this.rig.dispose();
  }
}
