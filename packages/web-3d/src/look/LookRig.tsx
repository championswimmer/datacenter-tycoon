import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, type ReactNode, type RefObject } from "react";
import type { OrthographicCamera } from "three";
import { subscribeTickFraction, getTickFraction } from "@datacenter-tycoon/web/store/tickFractionStore";
import { applyRendererSettings, setToneMappingOwner } from "../engine/rendererFactory.js";
import { getActiveEngine } from "../interaction/engineRegistry.js";
import { disposeGradeLut } from "./lut";
import { LookController, type SimClock } from "./lookController";
import { LookEffects } from "./LookEffects";
import type { QualitySettings } from "./quality";

export interface LookRigProps {
  /** Effective quality settings (tier table after accessibility overrides). */
  settings: QualitySettings;
  /** The user's day/night switch. */
  dayNight: boolean;
  /** `prefers-reduced-motion`: freezes the cycle at a fixed morning. */
  reducedMotion: boolean;
  /** Latest sim time (tick, subtick, running); a ref so frames never wait for a React render. */
  sim: RefObject<SimClock>;
  /** Extra effects inserted before tone mapping (the interaction epic's selection outline). */
  children?: ReactNode;
}

/**
 * R3F wrapper around the look: lights every scene with the same rig (hemisphere + fitted sun, #149): a fixed daylight on the
 * world map, constant indoor lighting in the datacenter hall, and the day/night cycle (#152) in the region view only and mounts the post-processing chain when the quality tier wants it (#150, #153). Place it AFTER `SceneHost` inside
 * the `<Canvas>` so its per-frame update runs once the camera has moved.
 */
export function LookRig({ settings, dayNight, reducedMotion, sim, children }: LookRigProps) {
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  const controller = useMemo(() => new LookController(), []);

  useEffect(() => {
    controller.attach(scene);
    invalidate();
    return () => controller.dispose();
  }, [controller, scene, invalidate]);

  useEffect(() => {
    controller.setQuality(settings);
    invalidate();
  }, [controller, settings, invalidate]);

  // `?tod=0.5` pins the time of day (QA / screenshots).
  useEffect(() => {
    const raw = new URLSearchParams(globalThis.location?.search ?? "").get("tod");
    const tod = raw === null ? Number.NaN : Number(raw);
    controller.setFixedTimeOfDay(Number.isFinite(tod) ? tod : undefined);
    invalidate();
  }, [controller, invalidate]);

  useEffect(() => {
    controller.setCycle(dayNight, reducedMotion);
    invalidate();
  }, [controller, dayNight, reducedMotion, invalidate]);

  // Tone mapping is applied exactly once: by the composer's ToneMapping effect when it runs, otherwise by the renderer.
  useEffect(() => {
    setToneMappingOwner(settings.postprocessing ? "postprocessing" : "renderer");
    applyRendererSettings(gl);
    invalidate();
  }, [gl, settings.postprocessing, invalidate]);

  // While the sun moves with the game clock the fraction store ticks every animation frame: keep the demand loop going.
  useEffect(
    () =>
      subscribeTickFraction(() => {
        if (sim.current?.running && controller.animated) invalidate();
      }),
    [controller, sim, invalidate],
  );

  useEffect(() => () => disposeGradeLut(), []);

  useFrame(() => {
    // Lighting follows the scene actually on screen (the controller's route switches at the fade midpoint), so the old
    // scene never shows the new scene's light.
    const shown = getActiveEngine()?.route?.scene;
    if (shown) controller.setEnvironment(shown);
    const clock = sim.current;
    if (clock) controller.update(camera, size.width / Math.max(size.height, 1), clock, getTickFraction());
  });

  const orthographic = (camera as OrthographicCamera).isOrthographicCamera === true;
  return settings.postprocessing ? (
    <LookEffects settings={settings} orthographic={orthographic}>
      {children}
    </LookEffects>
  ) : null;
}
