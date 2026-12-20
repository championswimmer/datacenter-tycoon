import { useEffect, useRef } from "react";
import { useFullGameState } from "@datacenter-tycoon/web/store/storeContext";
import { selectAudioSettings } from "@datacenter-tycoon/web/store/selectors";
import { ambient, playSound } from "@datacenter-tycoon/web/audio/AudioEngine";
import { subscribeActiveEngine } from "../interaction/engineRegistry.js";
import type { RenderModel } from "../model/types.js";
import { AmbientHum, zoomFraction } from "./ambient3d.js";
import { deriveSfx } from "./sfx3d.js";

const rackTotal = (state: { datacenters: readonly { placements: readonly unknown[] }[] }): number =>
  state.datacenters.reduce((sum, dc) => sum + dc.placements.length, state.datacenters.length * 1000);

/**
 * Mounts the 3D audio hooks (#146): build / failure / repair sounds from state changes, and the ambient hum scaled by the
 * camera zoom and the number of active racks. Renders nothing; lives in the normal React tree under the `StoreProvider`.
 * Honours the audio settings toggles (master, sfx, ambient) exactly like the 2D client.
 */
export function Audio3dHost({ model }: { model: RenderModel | undefined }) {
  const state = useFullGameState();
  const previous = useRef(state);
  const settings = selectAudioSettings(state);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const modelRef = useRef(model);
  modelRef.current = model;
  const hum = useRef(new AmbientHum(ambient));

  useEffect(() => {
    const previousState = previous.current;
    const sounds = deriveSfx(previousState, state);
    previous.current = state;
    for (const sound of sounds) playSound(sound, false);
    // The shared audio events rewrite the hum from the game state alone when racks or datacenters change: re-apply the
    // 3D scaling on the next frame.
    if (rackTotal(previousState) !== rackTotal(state)) hum.current.invalidate();
  }, [state]);

  useEffect(() => {
    let off: (() => void) | null = null;
    const stop = subscribeActiveEngine((engine) => {
      off?.();
      off = null;
      if (!engine) return;
      off = engine.frameDone.subscribe(() => {
        const module = engine.controller.activeModule;
        const model = modelRef.current;
        if (!module || !model) return;
        const rig = engine.rig as unknown as { getState?(): { distance: number } };
        const distance = rig.getState?.().distance ?? module.bounds.defaultDistance;
        let active = 0;
        let total = 0;
        const route = engine.controller.route;
        for (const dc of model.datacenters.values()) {
          if (route?.scene === "hall" && String(dc.id) !== route.datacenterId) continue;
          if (route?.scene === "district" && String(dc.regionId) !== route.regionId) continue;
          active += dc.power.activeRackCount;
          total += dc.power.totalRackCount;
        }
        hum.current.update({ scene: module.id, zoom: zoomFraction(distance, module.bounds), activeRacks: active, totalRacks: total }, settingsRef.current);
      });
    });
    return () => {
      stop();
      off?.();
    };
  }, []);

  return null;
}
