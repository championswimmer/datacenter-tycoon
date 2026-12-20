/**
 * Look controller: the imperative heart of the look epic. One per canvas. Each rendered frame it
 *
 * 1. computes the sky for the current game time (`DayNightClock`) — or a fixed pleasant morning when the cycle is off or
 *    reduced motion is requested,
 * 2. applies it to the lighting rig (sun, hemisphere, background, glass tint) and to the night-glow level,
 * 3. fits the sun's shadow frustum to the camera.
 *
 * It owns no React state and no GPU resources other than the single shadow map; `LookRig.tsx` is its thin R3F wrapper.
 */
import type { Camera, Scene } from "three";
import { DayNightClock, FROZEN_TIME_OF_DAY, seasonOf, skyAt, type SkyState } from "./dayNight";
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
export const FROZEN_SKY: SkyState = skyAt(FROZEN_TIME_OF_DAY, seasonOf(3, 1));

export class LookController {
  readonly rig: LightingRig;
  private readonly clock = new DayNightClock();
  private readonly applyGlow: (level: number) => void;
  private dayNight = true;
  private reducedMotion = false;
  private sky: SkyState = FROZEN_SKY;
  private fixedSky: SkyState | undefined;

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
    if (!this.animated) this.apply(this.fixedSky ?? FROZEN_SKY);
  }

  /**
   * Pins the sky to a time of day (0..1, 0.5 = noon), ignoring the game clock. For QA, screenshots and visual regression
   * (`?tod=0.5`); `undefined` returns to normal behaviour.
   */
  setFixedTimeOfDay(timeOfDay: number | undefined): void {
    this.fixedSky = timeOfDay === undefined ? undefined : skyAt(timeOfDay, seasonOf(3, 1));
    this.apply(this.fixedSky ?? (this.animated ? this.sky : FROZEN_SKY));
  }

  /** True when the sun moves with the game clock. */
  get animated(): boolean {
    return this.dayNight && !this.reducedMotion && this.fixedSky === undefined;
  }

  get currentSky(): SkyState {
    return this.sky;
  }

  /** Call once per rendered frame, after the camera has moved. */
  update(camera: Camera, aspect: number, sim: SimClock, tickFraction: number): void {
    const sky = this.animated ? this.clock.sky(sim.tick, sim.subtick, tickFraction, sim.running) : (this.fixedSky ?? FROZEN_SKY);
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
