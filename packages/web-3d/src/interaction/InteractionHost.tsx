import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { GameStore } from "@datacenter-tycoon/web/store/gameStore";
import type { RenderModel } from "../model/types";
import { navigateToScene } from "../engine/routes";
import { requestBuildDatacenter, requestRegionUtility } from "../scenes/district/districtEvents";
import { pickRegionLabel } from "../labels/labelHit";
import { setWorldUi } from "../scenes/world/worldUiStore";
import { subscribeActiveEngine } from "./engineRegistry";
import { InteractionController } from "./interactionController";
import { interactionStore } from "./interactionStore";
import { createSlotStatusCheck } from "./slotStatus";

/**
 * Mounts the `InteractionController` inside the R3F tree (it needs the canvas element, the scene and `invalidate`).
 * Renders nothing; the engine arrives through the engine registry because `SceneHost` owns its lifetime.
 */
export function InteractionHost({ model, gameStore }: { model: RenderModel | undefined; gameStore: GameStore }) {
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const controllerRef = useRef<InteractionController | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => {
    // `?debug=1`: expose the interaction store next to `window.__web3d` so headless smoke tests can read hover / selection.
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __web3dInteraction?: unknown }).__web3dInteraction = interactionStore;
    let controller: InteractionController | null = null;
    const unsubscribe = subscribeActiveEngine((engine) => {
      controller?.dispose();
      controller = null;
      controllerRef.current = null;
      if (!engine) return;
      controller = new InteractionController({
        engine,
        domElement: gl.domElement,
        scene,
        store: interactionStore,
        slotStatus: createSlotStatusCheck(gameStore),
        actions: {
          navigate: (route) => navigateToScene(route),
          requestBuild: requestBuildDatacenter,
          openUtility: requestRegionUtility,
          selectRegion: (regionId) => setWorldUi({ selectedRegionId: regionId }),
        },
        invalidate,
        pickOverlay: (x, y) => pickRegionLabel(document, x, y),
      });
      controller.setModel(modelRef.current);
      controllerRef.current = controller;
    });
    return () => {
      unsubscribe();
      controller?.dispose();
      controllerRef.current = null;
    };
  }, [gl, scene, invalidate, gameStore]);

  useEffect(() => {
    controllerRef.current?.setModel(model);
  }, [model]);

  // Scene swaps and animations land in rendered frames; re-plan there (the plan signature makes this near-free).
  useFrame(() => controllerRef.current?.sync());
  return null;
}
