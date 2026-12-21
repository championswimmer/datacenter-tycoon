import { Color, DirectionalLight, HemisphereLight, OrthographicCamera, PerspectiveCamera, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import { CASTER_HEIGHT, LightingRig, groundViewOf } from "./lighting";
import { INDOOR_SKY, WORLD_SKY, skyAt } from "./dayNight";
import { LookController, FROZEN_SKY } from "./lookController";
import { qualitySettingsFor } from "./quality";
import { glassUniforms } from "../render/glass";

function isoCamera(distance = 100, target: [number, number] = [0, 0]): PerspectiveCamera {
  const camera = new PerspectiveCamera(30, 16 / 9, 1, 2000);
  const pitch = Math.PI / 4;
  const yaw = Math.PI / 4;
  camera.position.set(
    target[0] + Math.sin(yaw) * Math.cos(pitch) * distance,
    Math.sin(pitch) * distance,
    target[1] + Math.cos(yaw) * Math.cos(pitch) * distance,
  );
  camera.lookAt(target[0], 0, target[1]);
  camera.updateMatrixWorld();
  return camera;
}

describe("groundViewOf", () => {
  it("finds the ground point the camera looks at and sizes a disc from the zoom", () => {
    const near = groundViewOf(isoCamera(60, [10, -20]), 16 / 9);
    expect(near.focus[0]).toBeCloseTo(10, 3);
    expect(near.focus[2]).toBeCloseTo(-20, 3);
    expect(near.focus[1]).toBe(0);
    const far = groundViewOf(isoCamera(240, [10, -20]), 16 / 9);
    expect(far.radius).toBeGreaterThan(near.radius * 3.5);
  });

  it("handles orthographic cameras (radius follows the frustum and zoom)", () => {
    const camera = new OrthographicCamera(-40, 40, 22, -22, 0.1, 1000);
    camera.position.set(70, 70, 70);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const base = groundViewOf(camera, 16 / 9).radius;
    camera.zoom = 2;
    camera.updateProjectionMatrix();
    expect(groundViewOf(camera, 16 / 9).radius).toBeCloseTo(base / 2, 5);
  });

  it("falls back to a finite focus when the camera looks at the horizon", () => {
    const camera = new PerspectiveCamera(30, 1, 1, 100);
    camera.position.set(0, 5, 0);
    camera.lookAt(0, 5, -10);
    camera.updateMatrixWorld();
    const view = groundViewOf(camera, 1);
    expect(view.focus.every(Number.isFinite)).toBe(true);
  });
});

describe("LightingRig", () => {
  it("adds exactly one hemisphere light and one shadow-casting directional sun", () => {
    const scene = new Scene();
    const rig = new LightingRig(1024);
    rig.attach(scene);
    const lights: unknown[] = [];
    scene.traverse((o) => {
      if ((o as DirectionalLight).isDirectionalLight || (o as HemisphereLight).isHemisphereLight) lights.push(o);
    });
    expect(lights).toHaveLength(2);
    expect(scene.children).toContain(rig.sun.target);
    expect(rig.sun.castShadow).toBe(true);
    expect(rig.sun.shadow.mapSize.x).toBe(1024);
    expect(scene.background).toBeInstanceOf(Color);
    rig.detach();
    expect(scene.children).toHaveLength(0);
    expect(scene.background).toBeNull();
  });

  it("attach is idempotent and re-attaching to another scene moves the lights", () => {
    const a = new Scene();
    const b = new Scene();
    const rig = new LightingRig();
    rig.attach(a);
    rig.attach(a);
    expect(a.children.filter((c) => c === rig.sun)).toHaveLength(1);
    rig.attach(b);
    expect(a.children).toHaveLength(0);
    expect(b.children).toContain(rig.sun);
  });

  it("resizes the single shadow map and drops the old render target", () => {
    const rig = new LightingRig(1024);
    const dispose = vi.fn();
    rig.sun.shadow.map = { dispose } as never;
    rig.setShadowMapSize(2048);
    expect(rig.sun.shadow.mapSize.x).toBe(2048);
    expect(dispose).toHaveBeenCalled();
    expect(rig.sun.shadow.map).toBeNull();
    rig.setShadowMapSize(2048);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("applies the sky: tints, intensities, background, glass uniforms, and turns shadows off when the light is gone", () => {
    const rig = new LightingRig();
    rig.attach(new Scene());
    const noon = skyAt(0.5, 0);
    rig.applySky(noon);
    expect(rig.sun.intensity).toBe(noon.lightIntensity);
    expect(rig.hemisphere.intensity).toBe(noon.hemisphereIntensity);
    expect(rig.sun.castShadow).toBe(true);
    expect(glassUniforms.uGlassSky.value.b).toBeGreaterThan(glassUniforms.uGlassSky.value.r);
    rig.applySky({ ...noon, lightIntensity: 0 });
    expect(rig.sun.castShadow).toBe(false);
  });

  it("fits the sun to the camera: target follows the focus, frustum scales with zoom", () => {
    const rig = new LightingRig(2048);
    rig.attach(new Scene());
    rig.applySky(skyAt(0.45, 0));
    rig.fit(isoCamera(60, [30, 0]), 16 / 9);
    const nearRight = rig.sun.shadow.camera.right;
    expect(Math.abs(rig.sun.target.position.x - 30)).toBeLessThan(1);
    rig.fit(isoCamera(200, [30, 0]), 16 / 9);
    expect(rig.sun.shadow.camera.right).toBeGreaterThan(nearRight * 2);
    // The sun sits on the light side, above the ground, high enough for the tallest casters.
    expect(rig.sun.position.y).toBeGreaterThan(CASTER_HEIGHT * 0.5);
  });

  it("scales the normal bias with the texel size so shadows stay clean at every zoom", () => {
    const rig = new LightingRig(2048);
    rig.attach(new Scene());
    rig.applySky(skyAt(0.45, 0));
    rig.fit(isoCamera(40), 1.6);
    const tight = rig.sun.shadow.normalBias;
    rig.fit(isoCamera(260), 1.6);
    expect(rig.sun.shadow.normalBias).toBeGreaterThan(tight);
  });
});

describe("LookController", () => {
  const sim = { tick: 0, subtick: 0, running: true };

  function make() {
    const glow = vi.fn();
    const controller = new LookController({ applyGlow: glow });
    controller.attach(new Scene());
    return { controller, glow };
  }

  it("is day with no glow at the start of the game", () => {
    const { controller, glow } = make();
    controller.update(isoCamera(), 1.6, sim, 0);
    expect(controller.currentSky.night).toBe(0);
    expect(glow).toHaveBeenLastCalledWith(0);
  });

  it("follows the game clock: a later date has a different sun and, deep into the cycle, night glow", () => {
    const { controller, glow } = make();
    controller.update(isoCamera(), 1.6, sim, 0);
    const early = controller.currentSky.sunElevationDeg;
    // 0.6 of a cosmetic day later is night.
    controller.update(isoCamera(), 1.6, { tick: 2, subtick: 12, running: true }, 0);
    expect(controller.currentSky.sunElevationDeg).not.toBeCloseTo(early, 1);
    expect(glow).toHaveBeenLastCalledWith(controller.currentSky.night);
    expect(controller.currentSky.night).toBeGreaterThan(0.5);
  });

  it("freezes the sun while paused", () => {
    const { controller } = make();
    controller.update(isoCamera(), 1.6, { tick: 1, subtick: 3, running: true }, 0.7);
    const sky = controller.currentSky;
    controller.update(isoCamera(), 1.6, { tick: 1, subtick: 3, running: false }, 0);
    expect(controller.currentSky.timeOfDay).toBeCloseTo(sky.timeOfDay, 9);
  });

  it("uses the fixed morning sky when the cycle is switched off or reduced motion is requested", () => {
    const { controller } = make();
    controller.setCycle(false, false);
    controller.update(isoCamera(), 1.6, { tick: 2, subtick: 12, running: true }, 0);
    expect(controller.currentSky).toBe(FROZEN_SKY);
    controller.setCycle(true, true);
    expect(controller.animated).toBe(false);
    controller.setCycle(true, false);
    expect(controller.animated).toBe(true);
  });

  it("can be pinned to a time of day for QA / visual regression", () => {
    const { controller } = make();
    controller.setFixedTimeOfDay(0.5);
    controller.update(isoCamera(), 1.6, { tick: 2, subtick: 12, running: true }, 0);
    expect(controller.currentSky.timeOfDay).toBeCloseTo(0.5, 9);
    controller.setFixedTimeOfDay(undefined);
    expect(controller.animated).toBe(true);
  });

  it("lights the world map with one fixed daylight: no sun movement and no night, whatever the date", () => {
    const { controller, glow } = make();
    controller.setEnvironment("world");
    expect(controller.animated).toBe(false);
    for (const at of [sim, { tick: 2, subtick: 12, running: true }, { tick: 7, subtick: 4, running: true }]) {
      controller.update(isoCamera(), 1.6, at, 0.5);
      expect(controller.currentSky).toBe(WORLD_SKY);
    }
    expect(WORLD_SKY.night).toBe(0);
    expect(glow).toHaveBeenLastCalledWith(0);
    // `?tod=` pins the district only; the world stays in daylight.
    controller.setFixedTimeOfDay(0.02);
    controller.update(isoCamera(), 1.6, sim, 0);
    expect(controller.currentSky).toBe(WORLD_SKY);
  });

  it("lights the datacenter hall with constant indoor light from overhead, not the sun", () => {
    const { controller, glow } = make();
    controller.setEnvironment("hall");
    expect(controller.animated).toBe(false);
    for (const at of [sim, { tick: 2, subtick: 12, running: true }]) {
      controller.update(isoCamera(), 1.6, at, 0);
      expect(controller.currentSky).toBe(INDOOR_SKY);
    }
    expect(glow).toHaveBeenLastCalledWith(0);
    expect(Math.hypot(...INDOOR_SKY.lightDirection)).toBeCloseTo(1, 5);
    expect(INDOOR_SKY.sunElevationDeg).toBeGreaterThan(70);
  });

  it("runs the day/night cycle in the region view only, and picks it up again when you come back", () => {
    const { controller } = make();
    const night = { tick: 2, subtick: 12, running: true };
    controller.setEnvironment("hall");
    controller.update(isoCamera(), 1.6, night, 0);
    controller.setEnvironment("district");
    expect(controller.animated).toBe(true);
    controller.update(isoCamera(), 1.6, night, 0);
    expect(controller.currentSky.night).toBeGreaterThan(0.5);
    controller.setEnvironment("world");
    controller.update(isoCamera(), 1.6, night, 0);
    expect(controller.currentSky).toBe(WORLD_SKY);
  });

  it("applies the tier's shadow map size and clears the glow on dispose", () => {
    const { controller, glow } = make();
    controller.setQuality(qualitySettingsFor("low"));
    expect(controller.rig.shadowMapSize).toBe(1024);
    controller.setQuality(qualitySettingsFor("high"));
    expect(controller.rig.shadowMapSize).toBe(4096);
    controller.dispose();
    expect(glow).toHaveBeenLastCalledWith(0);
  });
});
